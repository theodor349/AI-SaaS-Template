import { randomUUID } from "node:crypto";
import { appConfig } from "../../app.config";
import { api, internal } from "../../convex/_generated/api";
import { testExternalCustomerId } from "../../scripts/test-identity.mjs";
import {
  admin, appUrl, authenticatedDestination, billing, captureEvidence, convexAs, expect, expectStableLayout, local,
  openAs, openSandboxCheckout, planCard, polarSandbox, signIn, test, waitOutRateLimit,
} from "./fixtures.mjs";

test.skip(!appConfig.billing, "billing is off in app.config.ts");

test("selected plan opens checkout once after authentication; success URL alone cannot grant access", { tag: "@critical" }, async ({ page, createUser, sync }) => {
  const user = await createUser();
  const checkoutModels: string[] = [];
  sync.onAction<{ model: string }>("billing/polar:checkout", (call) => {
    checkoutModels.push(call.args.model);
    call.fail("Fixture checkout failure");
  });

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
    expect(checkoutModels).toEqual(["yearly"]);
  });

  await test.step("a success URL grants nothing", async () => {
    await page.goto("/app");
    await expect(page).toHaveURL("/billing");
    await expect(page.getByRole("heading", { name: "Notes", exact: true })).toHaveCount(0);
    await page.goto("/billing?confirmation=lifetime&customer_session_token=fixture-session");
    await expect(page).toHaveURL("/billing?confirmation=lifetime");
    await expect(page.getByText(/Payment confirmation pending/)).toBeVisible();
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
  await page.setViewportSize({ width: 390, height: 844 });
  await captureEvidence(page, "billing-summary-mobile");
  await page.setViewportSize({ width: 1280, height: 720 });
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

test("yearly-to-monthly requires confirmation and shows the scheduled plan without changing paid access", async ({ page, createUser, sync }) => {
  const user = await createUser({ plan: "yearly" });
  let requests = 0;
  sync.onAction("billing/polar:changeSubscription", (call) => {
    requests++;
    call.succeed(null);
  });
  await openAs(page, user, "/billing");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Switch to monthly" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("You will not be charged again until the end of your current one-year period.");
  await captureEvidence(page, "switch-monthly-confirmation");
  expect(requests).toBe(0);
  await dialog.getByRole("button", { name: "Keep current plan" }).click();
  // The pending label takes the idle label's place without moving the button.
  await expectStableLayout([page.getByRole("button", { name: /^(Switch to monthly|Confirming plan…)$/ })], async () => {
    await page.getByRole("button", { name: "Switch to monthly" }).click();
    await dialog.getByRole("button", { name: "Confirm switch" }).click();
    await expect(page.getByRole("button", { name: "Confirming plan…" })).toBeDisabled();
  });
  await expect.poll(() => requests).toBe(1);
  await billing.publish(user, { plan: "yearly", nextPlan: "monthly" });
  await expect(page.getByLabel("Plan", { exact: true })).toHaveValue("Yearly Pro");
  await expect(page.getByLabel("Next plan", { exact: true })).toHaveValue(/^Monthly Pro from /);
  await expect(page.getByRole("button", { name: "Scheduled", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Confirming plan…" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Cancel subscription" })).toBeEnabled();
  await page.setViewportSize({ width: 1280, height: 900 });
  await captureEvidence(page, "scheduled-plan");
  await page.reload();
  await expect(page.getByLabel("Next plan", { exact: true })).toHaveValue(/^Monthly Pro from /);
  expect(requests).toBe(1);
});

// Monthly and yearly subscriptions share this path, so monthly covers both.
test("a canceled subscription blocks plan switching with an accessible renewal explanation", async ({ page, createUser, sync }) => {
  const user = await createUser({ plan: "monthly" });
  let switchRequests = 0;
  sync.onAction("billing/polar:changeSubscription", (call) => {
    switchRequests++;
    call.forward();
  });
  await billing.publish(user, { plan: "monthly", cancelAtPeriodEnd: true });
  await openAs(page, user, "/billing?plan=yearly");
  await expect(page.getByRole("button", { name: "Renew subscription", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Renew", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Switch to yearly" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Get lifetime" })).toBeEnabled();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  const explanation = "Renew your subscription to switch to yearly";
  const trigger = page.getByRole("button", { name: "Switch to yearly" });
  await expect(trigger).toHaveAccessibleDescription(explanation);
  await expect(page.getByText(explanation, { exact: true })).toBeVisible();
  await captureEvidence(page, "canceled-monthly-explanation");
  // The button is disabled, so a click has to skip Playwright's wait for it to be enabled.
  // eslint-disable-next-line playwright/no-force-option
  await trigger.click({ force: true });
  await trigger.press("Enter");
  await trigger.press("Space");
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  expect(switchRequests).toBe(0);

  await billing.publish(user, { plan: "monthly" });
  await expect(page.getByRole("button", { name: "Switch to yearly" })).toBeEnabled();
  await expect(page.getByRole("alertdialog")).toBeVisible();
});

test("billing retries show progress until a yearly payment is confirmed", async ({ page, createUser }) => {
  const user = await createUser({ plan: "monthly" });
  await openAs(page, user, "/billing");
  await expect(page.getByLabel("Plan", { exact: true })).toHaveValue("Monthly Pro");

  await billing.failSync(user);
  await expect(page.getByText("Confirming your billing details", { exact: true })).toBeVisible();
  await expect(page.getByText("We couldn’t update your billing details", { exact: true })).toHaveCount(0);
  await expect(page.getByLabel("Plan", { exact: true })).toHaveValue("Monthly Pro");
  await captureEvidence(page, "after-retrying");

  await billing.publish(user, { plan: "yearly" });
  await expect(page.getByLabel("Plan", { exact: true })).toHaveValue("Yearly Pro");
  await expect(page.getByText("Confirming your billing details", { exact: true })).toHaveCount(0);
  await expect(page.getByText("We couldn’t update your billing details", { exact: true })).toHaveCount(0);
  await captureEvidence(page, "after-confirmed");
});

test("repeated switches and cancellation cycles confirm reactive state; failures clear obsolete expectations", async ({ page, createUser, sync }) => {
  const user = await createUser({ plan: "monthly" });
  // The subscription as the answered requests leave it. The answer to a request
  // is kept apart from the trusted publication, which `confirm` sends, to prove
  // the page never treats an answered request as entitlement.
  let plan: "monthly" | "yearly" = "monthly";
  let cancelAtPeriodEnd = false;
  let failNext = false;
  let answered = 0;
  sync.onAction<{ operation: string }>("billing/polar:changeSubscription", (call) => {
    if (failNext) {
      failNext = false;
      call.fail("Fixture provider failure");
      return;
    }
    const { operation } = call.args;
    if (operation === "monthly" || operation === "yearly") plan = operation;
    else cancelAtPeriodEnd = operation === "cancel";
    answered++;
    call.succeed(null);
  });
  let confirmed = 0;
  // Publishes the subscription once the page's next request has been answered.
  async function confirm() {
    await expect.poll(() => answered).toBe(++confirmed);
    await billing.publish(user, { plan, cancelAtPeriodEnd });
  }
  async function confirmSwitch(target: "monthly" | "yearly") {
    await page.getByRole("button", { name: `Switch to ${target}` }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(target === "yearly" ? "charged immediately" : "end of your current one-year period");
    await dialog.getByRole("button", { name: "Confirm switch" }).click();
  }
  const pendingPlan = page.getByRole("button", { name: "Confirming plan…" });
  const currentPlan = (card: "monthly" | "yearly") => planCard(page, card).getByRole("button", { name: "Current", exact: true });

  // The fake clock runs the 15-second unconfirmed-change timeout without waiting
  // it out. It must be installed before the page loads.
  await page.clock.install();
  await openAs(page, user, "/billing");
  await expect(currentPlan("monthly")).toBeDisabled();

  await test.step("leaving the confirmation sends nothing", async () => {
    await page.getByRole("button", { name: "Switch to yearly" }).click();
    await captureEvidence(page, "switch-yearly-confirmation");
    await page.getByRole("button", { name: "Keep current plan" }).click();
    expect(answered).toBe(0);
  });

  for (const target of ["yearly", "monthly", "yearly"] as const) {
    await test.step(`switch to ${target}`, async () => {
      const other = target === "monthly" ? "yearly" : "monthly";
      await confirmSwitch(target);
      await expect(pendingPlan).toBeDisabled();
      await expect(page.getByRole("button", { name: "Get lifetime" })).toBeDisabled();
      await expect(page.getByRole("button", { name: "Cancel subscription" })).toBeDisabled();
      await expect(currentPlan(other)).toBeDisabled();
      await confirm();
      await expect(page.getByLabel("Plan", { exact: true })).toHaveValue(target === "yearly" ? "Yearly Pro" : "Monthly Pro");
      await expect(currentPlan(target)).toBeDisabled();
      await expect(page.getByRole("button", { name: `Switch to ${other}` })).toBeEnabled();
    });
  }

  for (const action of ["Cancel subscription", "Renew", "Cancel subscription", "Renew subscription"]) {
    await test.step(action, async () => {
      await page.getByRole("button", { name: action, exact: true }).click();
      const pendingRenewal = page.getByRole("button", { name: "Confirming renewal…" });
      await expect(pendingRenewal).toHaveCount(action === "Cancel subscription" ? 1 : 2);
      await expect(pendingRenewal.first()).toBeDisabled();
      await expect(pendingRenewal.last()).toBeDisabled();
      await expect(page.getByRole("button", { name: "Get lifetime" })).toBeDisabled();
      await confirm();
      const nextAction = action === "Cancel subscription" ? "Renew subscription" : "Cancel subscription";
      await expect(page.getByRole("button", { name: nextAction, exact: true })).toBeEnabled();
      const dateLabel = action === "Cancel subscription" ? "Access ends" : "Paid through";
      await expect(page.getByLabel(dateLabel, { exact: true })).toBeDisabled();
    });
  }

  await test.step("a failed request clears its pending state", async () => {
    failNext = true;
    await confirmSwitch("monthly");
    await expect(page.getByText(/We couldn’t complete the billing request/)).toBeVisible();
    await confirmSwitch("monthly");
    await expect(pendingPlan).toBeDisabled();
    await confirm();
    await expect(page.getByLabel("Plan", { exact: true })).toHaveValue("Monthly Pro");
    await expect(page.getByRole("button", { name: "Switch to yearly" })).toBeEnabled();
  });

  await test.step("an answered request alone neither settles the change nor hides its timeout warning", async () => {
    await confirmSwitch("yearly");
    await expect(pendingPlan).toBeDisabled();
    const warning = page.getByRole("alert").filter({ hasText: "The change is still unconfirmed" });
    // Well within the minute a Clerk session token lasts.
    await page.clock.fastForward(15_000);
    await expect(warning).toBeVisible();
    await confirm();
    await expect(page.getByLabel("Plan", { exact: true })).toHaveValue("Yearly Pro");
    await expect(warning).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Switch to monthly" })).toBeEnabled();
  });
});

test("a confirmed switch stays settled when Pro later ends in the same page load", async ({ page, createUser, sync }) => {
  const user = await createUser({ plan: "monthly" });
  let requests = 0;
  sync.onAction("billing/polar:changeSubscription", (call) => {
    requests++;
    call.succeed(null);
  });
  await page.clock.install();
  await openAs(page, user, "/billing");
  await page.getByRole("button", { name: "Switch to yearly" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirm switch" }).click();
  await expect(page.getByRole("button", { name: "Confirming plan…" })).toBeDisabled();
  await expect.poll(() => requests).toBe(1);

  await billing.publish(user, { plan: "yearly" });
  await expect(page.getByLabel("Plan", { exact: true })).toHaveValue("Yearly Pro");
  await expect(page.getByRole("button", { name: "Confirming plan…" })).toHaveCount(0);

  // Pro ends without a reload, as after a withdrawal. The confirmed switch no
  // longer matches this state and must not count as pending again. Pausing the
  // page clock keeps the 15-second unconfirmed timer from firing during the
  // checks, which would otherwise re-enable the buttons and hide the bug.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  await billing.publish(user, { plan: "yearly", status: "ended" });
  await expect(page.getByRole("heading", { name: "Restore Pro access" })).toBeVisible();
  const plans = ["Choose monthly", "Choose yearly", "Get lifetime"];
  for (const name of plans) await expect(page.getByRole("button", { name, exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Opening checkout…" })).toHaveCount(0);

  await page.clock.runFor(16_000);
  await expect(page.getByText("The change is still unconfirmed")).toHaveCount(0);
  for (const name of plans) await expect(page.getByRole("button", { name, exact: true })).toBeEnabled();
  expect(requests).toBe(1);
});
