import { appConfig } from "../../app.config";
import { atWidths, expect, test } from "./fixtures.mjs";

test("legal documents show company details and fit the screen at 1280px and 390px", async ({ page }) => {
  for (const [path, heading] of [["/privacy", "Privacy Policy"], ["/terms", "Terms of Service"], ["/cookies", "Cookie Policy"]]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    await expect(page.getByText(`CVR ${appConfig.companyCvr}`).first()).toBeVisible();
    await expect(page.getByText(/\{\{|\}\}/)).toHaveCount(0);
    await atWidths(page, async () => {
      // Wide tables scroll inside their own container instead of widening the page.
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });
  }
  await expect(page.getByRole("cell", { name: /__session/ })).toBeVisible();
});
