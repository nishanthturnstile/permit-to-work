import { expect, test } from "@playwright/test";

test("the Foundry gallery and training permit share preview settings and preserve the sample", async ({
  page,
}) => {
  const requests = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/")) requests.push(request.url());
  });
  await page.goto("/design-system");
  await page.getByRole("button", { name: "Customize" }).click();
  await page.getByLabel("Accent color").selectOption("Plum");
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Training permit" }).click();
  const heading = page.getByRole("heading", { name: "Inspect pump guard" });
  const scenario = page.getByLabel("Training scenario");
  await expect(heading).toBeFocused();
  const review = page.getByRole("button", { name: "Review permit" });
  await expect(review).toHaveCSS("background-color", "rgb(128, 59, 131)");
  await review.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await page.getByLabel("Review note").fill("Confirm the equipment tag.");
  const save = page.getByRole("button", { name: "Save preview note" });
  await expect(save).toBeDisabled();
  await page.getByRole("checkbox").check();
  await expect(save).toHaveCSS("background-color", "rgb(128, 59, 131)");
  await save.click();

  await page.getByRole("tab", { name: "History" }).click();
  await expect(page.getByText("Permit submitted", { exact: true })).toBeVisible();
  await expect(page.getByText(/Preview note · Confirm/)).toBeVisible();
  await scenario.selectOption("closed");
  await expect(page.getByText("Vikram Das closed the permit at 15:30 IST.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "View closure" }).click();
  await expect(dialog).toContainText("Closed by Vikram Das at 15:30 IST.");
  await page.keyboard.press("Escape");

  await scenario.selectOption("outage");
  await expect(page.getByRole("button", { name: "Review unavailable" })).toBeDisabled();
  await expect(page.getByText("Plant server unreachable")).toBeVisible();
  await page.getByRole("link", { name: "Component gallery" }).click();
  await expect(page.getByRole("button", { name: "Primary", exact: true })).toHaveCSS(
    "background-color",
    "rgb(128, 59, 131)",
  );
  await page.getByRole("link", { name: "Training permit" }).click();
  await expect(scenario).toHaveValue("outage");
  await scenario.selectOption("review");
  await expect(page.getByText(/Preview note · Confirm/)).toBeVisible();
  expect(requests).toEqual([]);
});

test("the Foundry permit fits narrow screens and enlarged type", async ({ page }) => {
  await page.goto("/design-system#studio");
  await expect(page.getByRole("heading", { name: /inspect pump guard/i })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  for (const [width, scale] of [
    [1280, 100],
    [768, 100],
    [320, 100],
    [390, 200],
  ]) {
    await page.setViewportSize({ width, height: 850 });
    await page.evaluate((scale) => {
      document.documentElement.style.fontSize = scale + "%";
    }, scale);
    await page.getByLabel("Training scenario").selectOption("outage");
    await expect(page.getByRole("button", { name: "Review unavailable" })).toBeDisabled();
    const size = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(size, "Foundry at " + width).toBeLessThanOrEqual(width);
  }
});
