import { expect, test } from "@playwright/test";

test("review settings stay local and apply across components", async ({ page }) => {
  const requests = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/")) requests.push(request.url());
  });
  await page.goto("/design-system");
  const customize = page.getByRole("button", { name: "Customize" });
  const primary = page.getByRole("button", { name: "Primary", exact: true });
  await expect(primary).toHaveCSS("background-color", "rgb(0, 99, 91)");
  await expect(primary).toHaveCSS("border-radius", "6px");
  await expect(page.getByRole("heading", { name: "Design system" })).toHaveCSS(
    "font-family",
    /Source Sans 3/,
  );
  await customize.click();
  await page.getByLabel("Accent color").selectOption("Teal");
  await page.getByLabel("Corner radius").selectOption("0.25rem");
  await page.getByLabel("Minimum control height").selectOption({ label: "56 px" });
  await expect(page.getByRole("dialog").locator("pre")).toContainText("--radius: 0.25rem");
  await page.keyboard.press("Escape");
  await expect(customize).toBeFocused();
  await expect(primary).toHaveCSS("background-color", "rgb(0, 105, 119)");
  await expect(primary).toHaveCSS("border-radius", "4px");
  await expect(page.getByLabel("Area name")).toHaveCSS("min-height", "56px");
  await page.getByRole("button", { name: "Destructive", exact: true }).click();
  await expect(page.getByLabel("Variant", { exact: true })).toHaveValue("destructive");
  await page.getByLabel("State", { exact: true }).selectOption("Busy");
  await expect(page.locator("main pre")).toContainText(' pending busyLabel="Saving…"');
  await page.reload();
  await expect(customize).toHaveCSS("border-radius", "6px");
  await expect(primary).toHaveCSS("background-color", "rgb(0, 99, 91)");
  expect(requests).toEqual([]);
});

test("search, field associations, selection and modal keyboard behavior", async ({ page }) => {
  await page.goto("/design-system");
  const search = page.getByRole("searchbox", { name: "Search components" });
  await expect(search).toBeVisible();
  await page.keyboard.press("/");
  await expect(search).toBeFocused();
  await search.fill("combobox");
  await search.press("Enter");
  const worker = page.getByRole("combobox", { name: "Worker" });
  await worker.fill("Maya");
  await page.getByRole("option", { name: "Maya Rao" }).click();
  await expect(worker).toHaveValue("Maya Rao");
  const code = page.getByLabel("Area code");
  await expect(code).toHaveAccessibleDescription("Enter an area code.");
  await code.fill("UT");
  await expect(code).toHaveAccessibleDescription("Use the code on the site map.");
  await page.getByRole("link", { name: "Selection controls" }).click();
  await page.getByRole("radio", { name: "Contractor" }).click();
  await expect(page.getByRole("radio", { name: "Employee" })).not.toBeChecked();
  await page.getByRole("slider", { name: "Upload preview percentage" }).press("ArrowRight");
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "66");
  await page.getByRole("link", { name: "Overlays" }).click();
  const trigger = page.getByRole("button", { name: "Open dialog" });
  await trigger.click();
  await expect(page.getByRole("dialog", { name: "Work location" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
});

test("catalog pages fit compact layouts and enlarged text", async ({ page }) => {
  await page.goto("/design-system");
  await expect(page.getByRole("heading", { name: "Design system" })).toBeVisible();
  const links = await page.locator("aside a").evaluateAll((anchors) => anchors.map((a) => a.hash));
  for (const [width, scale] of [
    [320, 100],
    [390, 200],
    [768, 100],
    [1280, 100],
  ]) {
    await page.setViewportSize({ width, height: 850 });
    await page.evaluate((scale) => {
      document.documentElement.style.fontSize = scale + "%";
    }, scale);
    for (const hash of links) {
      await page.evaluate((hash) => {
        location.hash = hash;
      }, hash);
      await expect(page.locator("aside [aria-current]")).toHaveAttribute("href", hash);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
        hash + " at " + width,
      ).toBeLessThanOrEqual(width);
    }
  }
  await page.setViewportSize({ width: 390, height: 850 });
  await page.getByRole("button", { name: "Browse design system" }).click();
  await page.getByRole("link", { name: "Motion" }).click();
  await page.getByRole("button", { name: "Preview next step" }).click();
  await expect(page.locator('[aria-current="step"]')).toHaveText("Activation");
  await expect(page.locator(".setup-index")).toHaveCSS("transition-duration", "0s");
});

test("component index links to examples and register selection preserves status", async ({
  page,
}) => {
  await page.goto("/design-system#components");
  await page.getByLabel("Filter by export name").fill("DialogTrigger");
  await page.getByRole("button", { name: "Dialog", exact: true }).click();
  await expect(page.locator("main pre")).toContainText('from "@/components/ui/dialog"');
  await page.getByRole("link", { name: "View examples" }).click();
  await expect(page.getByRole("heading", { name: "Overlays" })).toBeVisible();
  await page.getByRole("link", { name: "Permit register" }).click();
  const selected = page.getByRole("button", { pressed: true });
  await expect(selected).toContainText("Closed");
  await page.getByRole("button", { name: /DWP-024/ }).click();
  await expect(selected).toContainText("Draft");
  await expect(page.getByRole("heading", { name: "Replace intake filter" })).toBeVisible();
  await page.getByRole("button", { name: /DWP-023/ }).click();
  await expect(page.getByText("Vikram Das closed the permit at 15:30 IST.")).toBeVisible();
});

test("My Work reveals review history alongside assigned reviews on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.goto("/design-system#my-work-inbox");
  const assigned = page.getByRole("region", { name: "Assigned reviews", exact: true });
  const history = page.getByRole("region", { name: "Review history", exact: true });
  await expect(assigned.getByRole("button", { name: /Your review is needed/ })).toBeVisible();
  await expect(history.locator("details")).not.toHaveAttribute("open", "");
  await history.locator("summary").focus();
  await page.keyboard.press("Enter");
  await history.getByRole("button", { name: /Awaiting Safety.*You approved/ }).click();
  await expect(page.getByRole("region", { name: "Selected review" })).toContainText("Awaiting Safety");
  await expect(assigned.getByRole("button", { name: /Your review is needed/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(412);
});

test("anchored overlays stay in view with enlarged text", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 940 });
  await page.goto("/design-system#overlays");
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  for (const name of ["Revision", "Sort by name"]) {
    const trigger = page.getByRole("button", { name, exact: true });
    await trigger.click();
    const popup = page.getByRole(name === "Revision" ? "dialog" : "menu");
    await expect(popup).toBeVisible();
    await expect(popup).toBeInViewport({ ratio: 0.99 });
    await page.keyboard.press("Escape");
    await expect(popup).toBeHidden();
  }
});
