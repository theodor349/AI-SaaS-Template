import { randomUUID } from "node:crypto";
import { appConfig } from "../../app.config";
import { api, internal } from "../../convex/_generated/api";
import {
  admin, allowClerkForms, captureEvidence, clerkUsersWithEmail, expect, local, openAs, planCard, polarSandbox,
  publicConvex, signIn, test, waitOutRateLimit, type ActionCall,
} from "./fixtures.mjs";

test.skip(!appConfig.billing, "billing is off in app.config.ts");

type Checkout = ActionCall<{ model: string }>;

function priceOf(product: { amount: number; currency: string }) {
  const formatter = new Intl.NumberFormat("en-US", { style: "currency", currency: product.currency });
  return formatter.format(product.amount / 10 ** (formatter.resolvedOptions().maximumFractionDigits ?? 2));
}

test("public plans lead to signup with the selected plan", { tag: "@critical" }, async ({ page }) => {
  await allowClerkForms(page);
  const products = await publicConvex.query(api.billing.catalog.products, {});
  expect(products).toHaveLength(3);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: `${appConfig.tagline}.` })).toBeVisible();
  await captureEvidence(page, "landing");
  for (const product of products) {
    const card = planCard(page, product.model);
    await expect(card).toContainText(priceOf(product));
    await expect(card.getByRole("link")).toHaveAttribute("href", `/sign-up?redirect_url=${encodeURIComponent(`/checkout?plan=${product.model}`)}`);
  }
  await planCard(page, "yearly").getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/sign-up\\?redirect_url=${encodeURIComponent("/checkout?plan=yearly")}$`));
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
});

test("a plan chosen before sign-in opens checkout after it, and a signed-in user can pick another", async ({ page, createUser, sync }) => {
  const user = await createUser();
  // Each checkout request waits here until the test fails it.
  const requests: Checkout[] = [];
  sync.onAction<{ model: string }>("billing/polar:checkout", (call) => { requests.push(call); });
  const models = () => requests.map((call) => call.args.model);
  const failLatest = () => requests.at(-1)!.fail("Fixture checkout failure");
  const redirecting = page.getByRole("heading", { name: "Redirecting to the payment page…" });
  const failure = page.getByRole("alert").filter({ hasText: "We couldn’t open the payment page" });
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
    await captureEvidence(page, "checkout-pending");
    failLatest();
    await expect(failure).toBeVisible();
    expect(models()).toEqual(["lifetime"]);
  });

  await test.step("a signed-in user picks another plan from the landing page", async () => {
    await page.reload();
    await expect(page).toHaveURL("/#pricing");
    await expect(page.getByRole("link", { name: "Get lifetime" })).toBeVisible();
    expect(models()).toEqual(["lifetime"]);
    await page.getByRole("link", { name: "Choose yearly" }).click();
    await expect(redirecting).toBeVisible();
    await expect.poll(() => requests.length).toBe(2);
    expect(models()).toEqual(["lifetime", "yearly"]);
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
    await captureEvidence(page, "checkout-pending-signup");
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
  // Dismissing drops ?plan= with a client navigation, which would abort a goto it overlaps.
  await expect(page).toHaveURL("/billing");
  await page.goto("/checkout?plan=yearly");
  await expect(page).toHaveURL("/billing?plan=yearly");
  await expect(page.getByRole("alertdialog", { name: "Switch to yearly?" })).toBeVisible();
  expect(checkoutModels).toEqual([]);
  await page.getByRole("button", { name: "Keep current plan" }).click();
  await expect(page).toHaveURL("/billing");
  await page.goto("/");
  await page.getByRole("link", { name: "Get lifetime" }).click();
  await expect(page).toHaveURL("/billing");
  expect(checkoutModels).toEqual([]);
  await page.getByRole("button", { name: "Get lifetime" }).click();
  await expect(page.getByText("We couldn’t open checkout")).toBeVisible();
  expect(checkoutModels).toEqual(["lifetime"]);
});
