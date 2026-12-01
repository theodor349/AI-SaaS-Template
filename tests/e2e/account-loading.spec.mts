import { appReady, atWidths, captureEvidence, expect, expectStableLayout, openAs, test } from "./fixtures.mjs";

test("account cards reserve their space while loading at 1280px and 390px", async ({ page, createUser, sync }) => {
  const user = await createUser();
  await openAs(page, user, "/account");
  await expect(page.getByLabel("Display name", { exact: true })).toBeVisible();

  const profile = page.locator('[data-slot="card"][aria-label="Profile"]');
  const dataExport = page.locator('[data-slot="card"][aria-label="Export your data"]');
  const deletion = page.locator('[data-slot="card"][aria-label="Account deletion"]');

  await atWidths(page, async (width) => {
    sync.holdResponses();
    await page.reload();

    await expect(page.getByRole("heading", { name: "Account", exact: true })).toBeVisible();
    for (const card of [profile, dataExport, deletion]) await expect(card).toHaveAttribute("aria-busy", "true");
    await expect(page.getByRole("button", { name: "Save profile" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Export data" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Delete account", exact: true })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Manage subscription" })).toHaveCount(0);
    await expect.poll(sync.pendingResponses).toBeGreaterThan(0);

    await expectStableLayout([profile, dataExport, deletion], async () => {
      await captureEvidence(page, `account-loading-${width}`);
      sync.releaseResponses();
      await expect(page.getByLabel("Display name", { exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Export data" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Delete account", exact: true })).toBeVisible();
      for (const card of [profile, dataExport, deletion]) await expect(card).not.toHaveAttribute("aria-busy", "true");
    });
    await captureEvidence(page, `account-loaded-${width}`);
  });
});

test("stalled account skeletons offer recovery and resolve when responses arrive", async ({ page, createUser, sync }) => {
  const user = await createUser();
  // The fake clock runs the 15-second recovery timeout without waiting it out.
  // It must be installed before the page loads.
  await page.clock.install();
  await openAs(page, user, "/account");
  await expect(page.getByLabel("Display name", { exact: true })).toBeVisible();

  sync.holdResponses();
  await page.reload();
  await expect(page.locator('[data-slot="card"][aria-busy="true"]')).toHaveCount(3);
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toHaveCount(0);
  // The server renders the skeletons too; their timeout starts once the page hydrates.
  await appReady(page);
  // Well within the minute a Clerk session token lasts.
  await page.clock.fastForward(15_000);

  await expect(page.getByRole("alert").filter({ hasText: "We couldn’t load your account" })).toHaveCount(3);
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(3);
  await expect(page.locator('[data-slot="card"][aria-busy="true"]')).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Delete account", exact: true })).toHaveCount(0);

  sync.releaseResponses();

  await expect(page.getByLabel("Display name", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Delete account", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
});
