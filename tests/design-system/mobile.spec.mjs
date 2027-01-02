import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test("touch selection controls have full-size targets", async ({ page }) => {
  await page.goto("/design-system#selection");
  for (const control of [
    page.getByRole("radio", { name: "Contractor" }),
    page.getByRole("checkbox", { name: "Requires review" }),
    page.getByRole("switch", { name: "Show active areas only" }),
  ]) {
    await expect(control).toBeVisible();
    const bounds = await control.boundingBox();
    expect(bounds.width).toBeGreaterThanOrEqual(48);
    expect(bounds.height).toBeGreaterThanOrEqual(48);
    const checked = await control.isChecked();
    await control.tap({ position: { x: 4, y: 4 } });
    await expect(control).toBeChecked({ checked: !checked });
  }
});

test("phone confirmation actions follow keyboard and visual order", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/design-system#overlays");
  await page.getByRole("button", { name: "Discard example" }).press("Enter");
  const dialog = page.getByRole("alertdialog");
  const cancel = dialog.getByRole("button", { name: "Cancel" });
  const discard = dialog.getByRole("button", { name: "Discard", exact: true });
  await expect(cancel).toBeFocused();
  expect((await cancel.boundingBox()).y).toBeLessThan((await discard.boundingBox()).y);
  await page.keyboard.press("Tab");
  await expect(discard).toBeFocused();
});

test("sheets fit the safe area and keep editing available in a short viewport", async ({
  page,
}) => {
  await page.goto("/design-system#studio");
  const review = page.getByRole("button", { name: "Review permit" });
  await review.tap();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();
  await page.evaluate(() => {
    const style = document.documentElement.style;
    style.setProperty("--safe-top", "30px");
    style.setProperty("--safe-right", "18px");
    style.setProperty("--safe-bottom", "14px");
    style.setProperty("--safe-left", "24px");
  });
  await page.setViewportSize({ width: 390, height: 360 });

  await expect
    .poll(async () => {
      const { y, height } = await sheet.boundingBox();
      return y + height;
    })
    .toBeLessThanOrEqual(360 - 14);
  const { x, y, width } = await sheet.boundingBox();
  expect(x).toBeGreaterThanOrEqual(24);
  expect(x + width).toBeLessThanOrEqual(390 - 18);
  expect(y).toBeGreaterThanOrEqual(30);

  const note = sheet.getByLabel("Review note");
  await note.tap();
  await note.fill("Check the equipment tag.");
  await expect(note).toBeFocused();
  await expect(note).toBeInViewport();
  await sheet.getByRole("checkbox").tap();
  await sheet.getByRole("button", { name: "Save preview note" }).tap();
  await expect(sheet).toBeHidden();
  await expect(review).toBeFocused();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.getByRole("heading", { name: "Inspect pump guard" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(844);
});
