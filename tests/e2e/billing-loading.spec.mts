import { appConfig } from "../../app.config";
import { atWidths, captureEvidence, expect, expectStableLayout, openAs, test } from "./fixtures.mjs";

test.skip(!appConfig.billing, "billing is off in app.config.ts");
const catalog = (["monthly", "yearly", "lifetime"] as const).map((model) => ({
  model, name: model, amount: 2000, currency: "USD", taxBehavior: "provider",
}));

test("billing remains visible with safe pending controls at 1280px and 390px", async ({ page, createUser, sync }) => {
  const user = await createUser();
  await openAs(page, user, "/billing");
  await expect(page.getByRole("button", { name: "Choose yearly" })).toBeVisible();
  // Keep real Clerk authentication and backend state. Substitute only display
  // prices, so loading coverage does not depend on configured sandbox products.
  sync.replaceQueryResult("billing/catalog:products", catalog);

  // Scope to main: while a cold page streams in, the document can briefly hold
  // a second, hidden copy of the skeleton outside it.
  const status = page.getByRole("main").locator('[data-slot="card"][aria-label="Billing status"]');
  const plans = page.getByRole("main").locator('[aria-label="Paid plans"]');
  await atWidths(page, async (width) => {
    sync.holdResponses();
    await page.reload();
    await expect(page.getByRole("heading", { name: "Billing", exact: true })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Main navigation" })).toHaveCount(1);
    await expect(status).toHaveAttribute("aria-busy", "true");
    await expect(plans).toHaveAttribute("aria-busy", "true");
    await expect(page.getByRole("button", { name: "Check payment status" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Choose yearly" })).toHaveCount(0);
    await expect.poll(sync.pendingResponses).toBeGreaterThan(0);

    await expectStableLayout([status, plans], async () => {
      await captureEvidence(page, `billing-loading-${width}`);
      sync.releaseResponses();
      await expect(status).not.toHaveAttribute("aria-busy", "true");
      await expect(page.getByRole("button", { name: "Choose yearly" })).toBeEnabled();
    });
    await captureEvidence(page, `billing-loaded-${width}`);
  });
});
