import { randomUUID } from "node:crypto";
import { appConfig } from "../../app.config";
import { api, internal } from "../../convex/_generated/api";
import { testExternalCustomerId } from "../../scripts/test-identity.mjs";
import {
  admin, appUrl, authenticatedDestination, billing, captureEvidence, convexAs, expect, local,
  openAs, openSandboxCheckout, polarSandbox, signIn, test, waitOutRateLimit,
} from "./fixtures.mjs";

test.skip(!appConfig.billing, "billing is off in app.config.ts");

test("selected plan opens checkout once after authentication; success URL alone cannot grant access", { tag: "@critical" }, async ({ page, createUser, sync }) => {
  const user = await createUser();
  const checkoutModels: string[] = [];
  sync.onAction<{ model: string }>("billing/polar:checkout", (call) => {
    checkoutModels.push(call.args.model);
    call.fail("Fixture checkout failure");
  });
  // The billing page asks Polar after a buyer returns. This user never paid, so
  // answer for Polar rather than create a sandbox customer.
  sync.onAction("billing/polar:recover", (call) => call.succeed(null));

  await test.step("the plan in the URL opens checkout once, after sign-in", async () => {
    await page.goto("/checkout?plan=yearly");
    await expect(page).toHaveURL(/\/sign-in\?/);
    await signIn(page, user);
    await expect(page.getByText("We couldn’t open the payment page")).toBeVisible();
    await expect(page).toHaveURL("/checkout");
    expect(checkoutModels).toEqual(["yearly"]);
    await page.reload();
    await expect(page).toHaveURL("/#pricing");
    // Billing only confirms subscriber plan switches from its URL; it never starts checkout.
    await page.goto("/billing?plan=yearly");
    await expect(page.getByRole("button", { name: "Choose yearly" })).toBeEnabled();
    await expect(page).toHaveTitle(`Billing — ${appConfig.appName}`);
    expect(checkoutModels).toEqual(["yearly"]);
  });

  await test.step("a success URL grants nothing", async () => {
    await page.goto("/app");
    await expect(page).toHaveURL("/billing");
    await expect(page.getByRole("heading", { name: "Notes", exact: true })).toHaveCount(0);
    await page.goto("/billing?confirmation=lifetime&customer_session_token=fixture-session");
    await expect(page).toHaveURL("/billing?confirmation=lifetime");
    await expect(page.getByRole("heading", { name: "Confirming your payment" })).toBeVisible();
    await expect(page.getByText(/^Waiting for confirmation/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Get lifetime" })).toHaveCount(0);
    await expect(page.getByText("Your paid access is confirmed.")).toHaveCount(0);
    const client = await convexAs(page);
    await expect(client.query(api.billing.account.application, {})).rejects.toThrow("PAID_ACCESS_REQUIRED");
    await expect(client.query(api.billing.account.application, {})).rejects.toThrow("PAID_ACCESS_REQUIRED");
    await captureEvidence(page, "confirmation-pending");
  });

  await test.step("the trusted billing publication confirms access and opens the product", async () => {
    await billing.grant(user);
    await expect(page).toHaveURL(authenticatedDestination);
    await expect(page.getByRole("heading", { name: "Notes", exact: true })).toBeVisible();
    await page.goto("/billing");
    await expect(page.getByText("You have lifetime access.")).toBeVisible();
    await captureEvidence(page, "lifetime-confirmed");
    await expect(page.getByRole("heading", { name: "Monthly", exact: true })).toHaveCount(0);
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Current" })).toBeDisabled();
    await page.getByRole("link", { name: "Dashboard", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Notes", exact: true })).toBeVisible();
  });
});

test("expiry removes paid pages reactively while billing and account controls remain accessible", { tag: "@critical" }, async ({ page, createUser }) => {
  const user = await createUser({ plan: "monthly" });
  await openAs(page, user, "/billing");
  await expect(page.getByLabel("Plan", { exact: true })).toHaveValue("Monthly Pro");
  await expect(page.getByLabel("Plan", { exact: true })).toBeDisabled();
  await expect(page.getByLabel("Paid through", { exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Cancel subscription" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Get lifetime" })).toBeVisible();
  await captureEvidence(page, "billing-active");
  await page.goto("/app");
  await expect(page.getByRole("heading", { name: "Notes", exact: true })).toBeVisible();
  const account = (await admin.query(internal.billing.state.get, { customerId: billing.ids(user).customerId }))!;
  expect(account.status).toBe("active");
  // An ended state is the same trusted publication used by reconciliation. No
  // browser-side success flags or mocked auth are involved.
  await billing.publish(user, { plan: "monthly", status: "ended" });
  await expect(page).toHaveURL("/billing");
  await expect(page.getByRole("heading", { name: "Restore Pro access" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Customer portal" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open profile menu" })).toBeVisible();
});

test("an app start after the plan ended elsewhere opens billing, though this browser remembered paid access", async ({ page, createUser, sync }) => {
  const user = await createUser({ plan: "monthly" });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openAs(page, user, "/app");
  await expect(page.getByRole("heading", { name: "Notes", exact: true })).toBeVisible();
  // The plan ends while the app is closed, as after a refund, so this browser still
  // remembers paid access. The paid queries answer before the account status here.
  await page.goto("/account");
  await billing.publish(user, { plan: "monthly", status: "ended" });
  sync.holdResponses("billing/account:status");
  await page.goto("/app");
  await expect(page).toHaveURL("/billing");
  sync.releaseResponses();
  await expect(page.getByRole("heading", { name: "Restore Pro access" })).toBeVisible();
  await expect(page.getByText("We couldn’t load your account")).toHaveCount(0);
  // The next start waits for the check instead of showing the app.
  expect(await page.evaluate(() => localStorage.getItem("paid-access"))).toBeNull();
  expect(errors).toEqual([]);
});

test("sandbox checkout and recovery work when another customer uses the sign-in email", { tag: ["@critical", "@polar"] }, async ({ page, createUser, sync, cleanup }) => {
  const user = await createUser();
  const polar = polarSandbox();
  const fixtureScope = `fixture-${local.config.id}`;
  // This customer represents a different worktree's existing customer. The
  // application must create its own customer rather than claim by email.
  const collision = await polar.customers.create({
    email: user.email, external_id: `${fixtureScope}:${user.id}`, metadata: { worktree_id: fixtureScope },
  });
  cleanup(() => polar.customers.delete(collision.id));
  await page.goto("/billing");
  await signIn(page, user);
  await openSandboxCheckout(page, sync, "Choose monthly");
  // Don't record provider pages, tokens, or payment details in PR artifacts.
  await page.goto("/billing");
  await expect(page.getByRole("button", { name: "Customer portal" })).toBeVisible();
  await expect(page.getByText("Your paid access is confirmed.")).toHaveCount(0);
  const client = await convexAs(page);
  await waitOutRateLimit(() => client.action(api.billing.polar.recover, {}));
  await expect(page.getByText("We couldn’t complete the billing request")).toHaveCount(0);
  const userId = await admin.query(internal.account.users.byClerkId, { clerkId: user.id });
  const account = (await admin.query(internal.billing.account.accountByUser, { userId: userId! }))!;
  expect(account.externalId).toBe(testExternalCustomerId(local, user.id));
  expect(account.customerId).not.toBe(collision.id);
  const owned = await polar.customers.get(account.customerId);
  expect(owned.email).toBe(user.email.replace("@", `+${local.config.id}@`));
  expect((await polar.customers.get(collision.id)).external_id).toBe(collision.external_id);
  // Poll provider-delivery tracking through a bounded operational query.
  await expect.poll(async () => (await admin.query(internal.billing.account.deliveryStatus, { customerId: account.customerId })).delivered).toBe(true);
});

// Creates its own code, so the token needs the discounts:read and
// discounts:write scopes. Projects whose token lacks them skip this test.
test("a 100% discount code on the lifetime product grants lifetime Pro through sandbox checkout", { tag: "@polar" }, async ({ page, createUser, sync, cleanup }) => {
  const polar = polarSandbox();
  const canCreateCodes = await polar.discounts.list({ limit: 1 }).then(() => true, (error: { statusCode?: number }) => {
    if (error.statusCode === 403) return false;
    throw error;
  });
  test.skip(!canCreateCodes, "POLAR_ACCESS_TOKEN lacks the discounts:read and discounts:write scopes.");
  const code = `FIXTURE${randomUUID().slice(0, 8).toUpperCase()}`;
  const discount = await polar.discounts.create({
    type: "percentage", basis_points: 10000, duration: "once", code, max_redemptions: 1,
    name: `fixture-${local.config.id} lifetime`, products: [local.env.POLAR_PRODUCT_LIFETIME],
  });
  cleanup(() => polar.discounts.delete(discount.id));
  const user = await createUser();
  await page.goto("/billing");
  await signIn(page, user);
  await openSandboxCheckout(page, sync, "Get lifetime");
  // Polar's page ignores clicks until it has hydrated and can re-render the code
  // field empty after a fill. "Add discount code" disappears once the field opens,
  // and "Apply" shows only while the field has text, so retry each step from
  // what is on the page until the free total appears.
  const codeField = page.getByRole("textbox", { name: "Discount code" });
  const getForFree = page.getByRole("button", { name: "Get for free" });
  await expect(async () => {
    if (await getForFree.isHidden()) {
      if (await codeField.isHidden()) await page.getByRole("button", { name: "Add discount code" }).click({ timeout: 1000 });
      await codeField.fill(code, { timeout: 1000 });
      await page.getByRole("button", { name: "Apply" }).click({ timeout: 1000 });
    }
    await expect(getForFree).toBeVisible({ timeout: 5000 });
  }).toPass();
  await getForFree.click();
  await page.waitForURL((url) => url.href.startsWith(`${appUrl}/billing?confirmation=lifetime`));
  // Webhook forwarding may be off, so ask for reconciliation as the billing page's recovery does.
  const client = await convexAs(page);
  await waitOutRateLimit(() => client.action(api.billing.polar.recover, {}));
  await expect(page).toHaveURL(authenticatedDestination);
  await page.goto("/billing");
  await expect(page.getByText("You have lifetime access.")).toBeVisible();
});
