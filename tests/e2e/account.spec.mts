import { appConfig } from "../../app.config";
import { api, internal } from "../../convex/_generated/api";
import { testTokenIdentifier } from "../../scripts/test-identity.mjs";
import {
  admin, captureEvidence, convexAs, expect, local, openAs, openSandboxCheckout, polarSandbox, signIn, signOut, test, type TestUser,
} from "./fixtures.mjs";

// The local Clerk instance has no webhook delivery to a loopback backend, so this
// drives the trusted deletion consumer that Clerk's user.deleted event would,
// and waits for the cleanup to finish.
async function deliverClerkDeletion(user: TestUser) {
  const requestId = await admin.mutation(internal.account.lifecycle.requestClerkDeletion, { clerkId: user.id, eventAt: Date.now(), deliveryId: `e2e-${user.id}` });
  await expect.poll(async () => (await admin.query(internal.account.lifecycle.context, { requestId }))?.status).toBe("completed");
}

test("unpaid owners edit profiles, preserve drafts, request deletion and recover independently", { tag: "@critical" }, async ({ page, createUser, newVisitor, sync }) => {
  const alice = await createUser();
  const bob = await createUser();
  const other = await newVisitor();
  for (const [target, user] of [[page, alice], [other, bob]] as const) {
    await openAs(target, user, "/account");
    await expect(target.getByRole("heading", { name: "Account", exact: true })).toBeVisible();
    await expect(target.getByRole("button", { name: "Open profile menu" })).toBeVisible();
  }
  const email = page.getByLabel("Email", { exact: true });
  const displayName = page.getByLabel("Display name", { exact: true });

  await test.step("a saved display name persists and shows in the profile menu", async () => {
    await expect(email).toHaveValue(alice.email);
    await expect(email).toBeDisabled();
    await expect(displayName).toHaveValue(alice.name);
    await displayName.fill("  Local name  ");
    // Saving shows a disabled pending button until the backend answers.
    sync.holdResponses();
    await page.getByRole("button", { name: "Save profile" }).click();
    await expect(page.getByRole("button", { name: "Saving...", exact: true })).toBeDisabled();
    sync.releaseResponses();
    await expect(page.getByRole("button", { name: "Save profile" })).toBeEnabled();
    await expect(displayName).toHaveValue("Local name");
    await page.reload();
    await expect(displayName).toHaveValue("Local name");
    await expect(email).toHaveValue(alice.email);
    await expect(email).toBeDisabled();
    await page.getByRole("button", { name: "Open profile menu" }).click();
    await expect(page.getByRole("menu").getByText("Local name", { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
  });

  await test.step("a provider profile update leaves an unsaved draft and the saved name alone", async () => {
    await displayName.fill("Unsaved edit");
    await admin.mutation(internal.account.users.syncProfile, { profile: { clerkId: alice.id, email: alice.email, firstName: "Provider name", lastName: "Provider surname", updatedAt: Date.now() + 1000 }, eventAt: Date.now() + 1000 });
    await expect(displayName).toHaveValue("Unsaved edit");
    await page.reload();
    await expect(displayName).toHaveValue("Local name");
  });

  await test.step("a deletion request belongs to its owner alone and can be undone", async () => {
    await page.getByRole("button", { name: "Delete account", exact: true }).click();
    await page.getByRole("button", { name: "Request deletion", exact: true }).click();
    await expect(page.getByText(/Deletion scheduled for/)).toBeVisible();
    await captureEvidence(page, "deletion-pending");
    await expect(other.getByRole("button", { name: "Undo deletion" })).toHaveCount(0);
    const client = await convexAs(other);
    expect(await client.query(api.account.lifecycle.current, {})).toBeNull();
    await expect(client.mutation(api.account.lifecycle.recover, {})).rejects.toThrow("RECOVERY_UNAVAILABLE");
    // A provider operation may hold the request briefly; retry the actual UI.
    await expect(async () => {
      await page.getByRole("button", { name: "Undo deletion" }).click();
      await expect(page.getByRole("button", { name: "Delete account", exact: true })).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 30_000 });
    await captureEvidence(page, "deletion-recovered");
  });

  await test.step("signing out leaves the other visitor signed in", async () => {
    if (appConfig.billing) {
      await page.getByRole("button", { name: "Open profile menu" }).click();
      await page.getByRole("menuitem", { name: "Billing", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Billing", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Open profile menu" })).toBeVisible();
    }
    await page.getByRole("button", { name: "Open profile menu" }).click();
    await page.getByRole("menuitem", { name: "Sign out", exact: true }).click();
    await expect(page).toHaveURL(/\/sign-in|\/$/);
    await expect(other.getByRole("heading", { name: "Account", exact: true })).toBeVisible();
  });
});

test("provider deletion supersedes an open user request and completes cleanup", { tag: "@critical" }, async ({ page, createUser }) => {
  const user = await createUser();
  await openAs(page, user, "/account");
  await page.getByRole("button", { name: "Delete account", exact: true }).click();
  await page.getByRole("button", { name: "Request deletion", exact: true }).click();
  await expect(page.getByText(/Deletion scheduled for/)).toBeVisible();
  // Remove the actual worktree-labelled identity, as a deletion at Clerk does.
  await user.cleanup();
  await deliverClerkDeletion(user);
  expect(await admin.query(internal.account.users.lookupCurrent, { tokenIdentifier: testTokenIdentifier(local.env, user.id) })).toEqual({ status: "deleting" });
  await page.reload();
  await expect(page.getByRole("navigation", { name: "Main navigation" }).getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Account", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Undo deletion" })).toHaveCount(0);
});

test("a deleted account's email can open checkout again on a new account", { tag: ["@critical", "@polar"] }, async ({ page, createUser, sync }) => {
  test.skip(!appConfig.billing, "billing is off in app.config.ts");
  const first = await createUser();
  const polar = polarSandbox();
  // Opening checkout creates the first account's Polar customer.
  await page.goto("/billing");
  await signIn(page, first);
  await openSandboxCheckout(page, sync, "Choose monthly");
  await page.goto("/billing");
  const userId = await admin.query(internal.account.users.byClerkId, { clerkId: first.id });
  const { customerId } = (await admin.query(internal.billing.account.accountByUser, { userId: userId! }))!;
  await signOut(page);
  await first.cleanup();
  await deliverClerkDeletion(first);
  await expect(polar.customers.get(customerId)).rejects.toMatchObject({ statusCode: 404 });
  // Polar allows one customer per email, so the new account's customer needs the old one gone.
  const second = await createUser({ email: first.email });
  await page.goto("/billing");
  await signIn(page, second);
  await openSandboxCheckout(page, sync, "Choose monthly");
});
