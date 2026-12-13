import { appConfig } from "../../app.config";
import { captureEvidence, expect, openAs, test } from "./fixtures.mjs";

test.skip(!appConfig.billing, "billing is off in app.config.ts");

// Confirming schedules the refund, which calls the Polar sandbox for the fixture
// order. @serial runs it alone, like the tests that open a real checkout, but
// keeps it in the nightly and pull request runs, which leave those out.
test("a purchase can be withdrawn after a confirmation step", { tag: ["@critical", "@serial"] }, async ({ page, createUser }) => {
  const user = await createUser({ plan: "monthly" });
  await openAs(page, user, "/billing");
  const card = page.getByLabel("Withdraw from contract", { exact: true });
  await expect(card).toContainText("Monthly Pro, bought");
  await card.getByRole("button", { name: "Withdraw from contract" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Confirm your withdrawal" });
  await expect(dialog).toContainText("Monthly Pro");
  await expect(dialog).toContainText(`fixture-order-${user.id}-monthly`);
  await expect(dialog).toContainText(user.email);
  await captureEvidence(page, "withdrawal-confirmation");
  // Leaving the confirmation step withdraws nothing.
  await dialog.getByRole("button", { name: "Keep purchase" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(card.getByRole("button", { name: "Withdraw from contract" })).toBeEnabled();

  await card.getByRole("button", { name: "Withdraw from contract" }).click();
  await dialog.getByRole("button", { name: "Confirm withdrawal" }).click();
  await expect(card.getByText(/^Withdrawal received .+\. Your refund is being processed\.$/)).toBeVisible();
  await expect(card.getByRole("button", { name: "Withdraw from contract" })).toHaveCount(0);
  await captureEvidence(page, "withdrawal-received");
  await page.reload();
  await expect(card.getByText(/^Withdrawal received /)).toBeVisible();
});
