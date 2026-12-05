import { randomUUID } from "node:crypto";
import { appConfig } from "../../app.config";
import { api, internal } from "../../convex/_generated/api";
import {
  admin, allowClerkForms, atWidths, captureEvidence, clerkUsersWithEmail, expect, local, openAs, planCard, polarSandbox,
  publicConvex, signIn, test, waitOutRateLimit, type ActionCall,
} from "./fixtures.mjs";

test.skip(!appConfig.billing, "billing is off in app.config.ts");

type Checkout = ActionCall<{ model: string }>;

function priceOf(product: { amount: number; currency: string }) {
  const formatter = new Intl.NumberFormat("en-US", { style: "currency", currency: product.currency });
  return formatter.format(product.amount / 10 ** (formatter.resolvedOptions().maximumFractionDigits ?? 2));
}

test("public plans lead to signup with the selected plan at 1280px and 390px", { tag: "@critical" }, async ({ page }) => {
  await allowClerkForms(page);
  const products = await publicConvex.query(api.billing.catalog.products, {});
  expect(products).toHaveLength(3);

  await atWidths(page, async (width) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: `${appConfig.tagline}.` })).toBeVisible();
    await expect(page.getByRole("link", { name: "Choose monthly" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await captureEvidence(page, `landing-${width}`);

    for (const product of products) {
      await page.goto("/");
      const card = planCard(page, product.model);
      await expect(card).toContainText(priceOf(product));
      await card.getByRole("link").click();
      await expect(page).toHaveURL(new RegExp(`/sign-up\\?redirect_url=${encodeURIComponent(`/checkout?plan=${product.model}`)}$`));
      await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
    }
  });
});

test("checkout shows progress after sign-in and for signed-in users, with explicit retries", async ({ page, createUser, sync }) => {
  const user = await createUser();
  // Each checkout request waits here until the test fails it.
  const requests: Checkout[] = [];
  sync.onAction<{ model: string }>("billing/polar:checkout", (call) => { requests.push(call); });
  const models = () => requests.map((call) => call.args.model);
  const failLatest = () => requests.at(-1)!.fail("Fixture checkout failure");
  const redirecting = page.getByRole("heading", { name: "Redirecting to the payment page…" });
  const failure = page.getByRole("alert").filter({ hasText: "We couldn’t open the payment page" });
  await page.setViewportSize({ width: 390, height: 900 });
  await allowClerkForms(page);

  await test.step("a plan chosen before sign-in opens checkout after it", async () => {
    await page.goto("/");
    await page.getByRole("link", { name: "Get lifetime" }).click();
    await page.getByRole("link", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(/\/sign-in\?/);
    await signIn(page, user);
    await expect(redirecting).toBeVisible();
    await expect.poll(() => requests.length).toBe(1);
    await expect(page).toHaveURL("/checkout");
    await expect(page.getByRole("heading", { name: "Billing", exact: true })).toHaveCount(0);
    await captureEvidence(page, "checkout-pending-390");
    failLatest();
    await expect(failure).toBeVisible();
    expect(models()).toEqual(["lifetime"]);
  });

  await test.step("retrying shows progress again", async () => {
    await page.getByRole("button", { name: "Retry checkout" }).click();
    await expect(redirecting).toBeVisible();
    await expect(page.getByRole("button", { name: "Retry checkout" })).toHaveCount(0);
    await expect.poll(() => requests.length).toBe(2);
  });

  await test.step("a page restored from the back cache offers checkout again", async () => {
    // Back from the provider can restore this page from cache mid-checkout. It
    // must offer checkout again instead of a pending state that never resolves.
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
    await expect(page.getByRole("button", { name: "Continue to checkout" })).toBeVisible();
    await expect(failure).toHaveCount(0);
    failLatest();
    await page.getByRole("button", { name: "Continue to checkout" }).click();
    await expect(redirecting).toBeVisible();
    await expect.poll(() => requests.length).toBe(3);
    failLatest();
    await expect(failure).toBeVisible();
  });

  await test.step("a signed-in user picks another plan from the landing page", async () => {
    await page.reload();
    await expect(page).toHaveURL("/#pricing");
    await expect(page.getByRole("link", { name: "Get lifetime" })).toBeVisible();
    expect(models()).toEqual(["lifetime", "lifetime", "lifetime"]);
    await page.getByRole("link", { name: "Choose yearly" }).click();
    await expect(redirecting).toBeVisible();
    await expect.poll(() => requests.length).toBe(4);
    expect(models()).toEqual(["lifetime", "lifetime", "lifetime", "yearly"]);
    failLatest();
    await expect(failure).toBeVisible();
  });
});

test("a new visitor creates an account and reaches Polar sandbox checkout for the chosen plan", { tag: ["@critical", "@polar"] }, async ({ page, sync, signUpEmail }) => {
  const email = signUpEmail();
  const polar = polarSandbox();
  // Each checkout request waits here until the test sends it on to the backend.
  const requests: Checkout[] = [];
  sync.onAction<{ model: string }>("billing/polar:checkout", (call) => { requests.push(call); });
  await allowClerkForms(page);

  await test.step("sign up with the yearly plan selected", async () => {
    await page.goto("/");
    await page.getByRole("link", { name: "Choose yearly" }).click();
    await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
    await expect(page.getByLabel("Selected plan").getByRole("heading", { name: "Yearly Pro" })).toBeVisible();
    expect(requests).toEqual([]);
    await page.getByLabel("Email address", { exact: true }).fill(email);
    for (const [label, value] of [["First name", "Landing"], ["Last name", "Test"], ["Password", `Landing-${randomUUID()}!`]]) {
      const input = page.getByLabel(label, { exact: true });
      if (await input.isVisible()) await input.fill(value);
    }
    const verificationPrepared = page.waitForResponse((response) =>
      response.request().method() === "POST" && new URL(response.url()).pathname.endsWith("/prepare_verification"));
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    expect((await verificationPrepared).ok()).toBe(true);
    await expect(page.getByRole("heading", { name: "Verify your email" })).toBeVisible();
    await page.getByRole("textbox", { name: "Enter verification code" }).fill("424242");
  });

  await test.step("checkout opens for the plan at Polar", async () => {
    await expect(page.getByRole("heading", { name: "Redirecting to the payment page…" })).toBeVisible();
    await expect.poll(() => requests.length).toBe(1);
    await expect(page).toHaveURL("/checkout");
    await captureEvidence(page, "checkout-pending-1280");
    // Another run may have spent the sandbox Polar budget. The page then offers
    // a retry, which sends the next request.
    let sent = 0;
    await waitOutRateLimit(async () => {
      if (sent === requests.length) {
        await page.getByRole("button", { name: "Retry checkout" }).click();
        await expect.poll(() => requests.length).toBeGreaterThan(sent);
      }
      const call = requests[sent++];
      call.forward();
      const outcome = await call.forwardedAnswer;
      if (!outcome.success) throw outcome.error;
    });
    await expect(page).toHaveURL(/https:\/\/sandbox\.polar\.sh\/checkout\//);
    expect(new Set(requests.map((call) => call.args.model))).toEqual(new Set(["yearly"]));
  });

  await test.step("the new account has its own Polar customer and no paid access", async () => {
    const users = await clerkUsersWithEmail(email);
    expect(users).toHaveLength(1);
    const userId = await admin.query(internal.account.users.byClerkId, { clerkId: users[0].id });
    expect(userId).toBeTruthy();
    const account = await admin.query(internal.billing.account.accountByUser, { userId: userId! });
    expect(account).toBeTruthy();
    const checkouts = await polar.checkouts.list({ customer_id: account!.customerId, limit: 10 });
    expect(checkouts.items).toHaveLength(1);
    expect(checkouts.items[0].products.map((product) => product.id)).toEqual([local.env.POLAR_PRODUCT_YEARLY]);
    // Returning without paying must leave this new account without Pro access.
    await page.goto("/app");
    await expect(page).toHaveURL("/billing");
    await expect(page.getByText("Your paid access is confirmed.")).toHaveCount(0);
  });
});

test("existing Pro users switch recurring plans and buy lifetime through billing", async ({ page, createUser, sync }) => {
  const user = await createUser({ plan: "monthly" });
  const checkoutModels: string[] = [];
  sync.onAction<{ model: string }>("billing/polar:checkout", (call) => {
    checkoutModels.push(call.args.model);
    call.fail("Fixture checkout failure");
  });
  await openAs(page, user);
  await page.goto("/");
  await page.getByRole("link", { name: "Switch to yearly" }).click();
  await expect(page).toHaveURL("/billing?plan=yearly");
  await expect(page.getByRole("alertdialog", { name: "Switch to yearly?" })).toBeVisible();
  await page.getByRole("button", { name: "Keep current plan" }).click();
  await page.goto("/checkout?plan=yearly");
  await expect(page).toHaveURL("/billing?plan=yearly");
  await expect(page.getByRole("alertdialog", { name: "Switch to yearly?" })).toBeVisible();
  expect(checkoutModels).toEqual([]);
  await page.getByRole("button", { name: "Keep current plan" }).click();
  await page.goto("/");
  await page.getByRole("link", { name: "Get lifetime" }).click();
  await expect(page).toHaveURL("/billing");
  expect(checkoutModels).toEqual([]);
  await page.getByRole("button", { name: "Get lifetime" }).click();
  await expect(page.getByText("We couldn’t open checkout")).toBeVisible();
  expect(checkoutModels).toEqual(["lifetime"]);
});

test("lifetime users see every plan's price on the landing page, with lifetime as their current plan", async ({ page, createUser }) => {
  const user = await createUser({ plan: "lifetime" });
  await openAs(page, user, "/#pricing");
  const products = await publicConvex.query(api.billing.catalog.products, {});
  for (const product of products) {
    const card = planCard(page, product.model);
    await expect(card).toContainText(priceOf(product));
    await expect(card.getByRole("button", { name: product.model === "lifetime" ? "Current" : "Included" })).toBeDisabled();
  }
  await expect(page.getByRole("link", { name: /^(Choose|Switch to|Get) / })).toHaveCount(0);
});
