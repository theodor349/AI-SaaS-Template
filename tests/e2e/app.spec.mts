import { appConfig } from "../../app.config";
import { api } from "../../convex/_generated/api";
import { appReady, appUrl, authenticatedDestination, billing, convexAs, expect, openAs, signIn, signOut, test } from "./fixtures.mjs";

// The application page requires Pro, so these identity tests use paid users.
const paid = { plan: "lifetime" } as const;

test("Clerk identity reaches paid local Convex and persists across reloads", { tag: "@critical" }, async ({ page, createUser }) => {
  const user = await createUser(paid);
  await openAs(page, user);
  const client = await convexAs(page);
  expect(await client.query(api.billing.account.application, {})).toEqual({ name: user.name });
  await page.getByRole("link", { name: "Dashboard", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Notes", exact: true })).toBeVisible();
  await expect(page.getByText(`Welcome ${user.name}!`, { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText(`Welcome ${user.name}!`, { exact: true })).toBeVisible();
  await signOut(page);
  await expect(page.getByRole("heading", { name: "Notes", exact: true })).toHaveCount(0);
});

test("without billing, a new account uses the application and billing pages are not found", { tag: "@critical" }, async ({ page, createUser }) => {
  test.skip(appConfig.billing, "billing is on in app.config.ts");
  const user = await createUser();
  await page.goto("/");
  await expect(page.locator("#pricing")).toHaveCount(0);
  await signIn(page, user);
  await page.goto("/app");
  await expect(page.getByText(`Welcome ${user.name}!`, { exact: true })).toBeVisible();
  for (const path of ["/billing", "/checkout?plan=monthly"]) {
    expect((await page.goto(path))?.status(), path).toBe(404);
  }
});

test("sign-in fallback and return-to redirects reach the configured application destination", { tag: "@critical" }, async ({ page, createUser }) => {
  const user = await createUser(paid);
  await page.goto("/sign-in");
  await signIn(page, user);
  await expect(page).toHaveURL(authenticatedDestination);
  await expect(page.getByText(`Welcome ${user.name}!`, { exact: true })).toBeVisible();
  await signOut(page);
  await page.goto("/app?tab=profile");
  await signIn(page, user);
  await expect(page).toHaveURL("/app?tab=profile");
  await expect(page.getByText(`Welcome ${user.name}!`, { exact: true })).toBeVisible();
});

test("a session that ends on an open page offers sign-in back to that page", async ({ page, createUser }) => {
  const user = await createUser(paid);
  await openAs(page, user, "/account");
  await expect(page.getByRole("heading", { name: "Account", exact: true })).toBeVisible();
  // Ends the session in place, as signing out in another tab does.
  await page.waitForFunction(() => window.Clerk?.session);
  await page.evaluate(() => window.Clerk.session!.end());
  await page.getByRole("region", { name: "You’ve been signed out." }).getByRole("button", { name: "Sign in", exact: true }).click();
  await signIn(page, user);
  await expect(page).toHaveURL("/account");
  await expect(page.getByRole("heading", { name: "Account", exact: true })).toBeVisible();
});

test("revoked sessions remove protected content and restored cookies cannot re-enter", { tag: "@critical" }, async ({ page, createUser, newVisitor }) => {
  const user = await createUser(paid);
  await openAs(page, user, "/app");
  await expect(page.getByText(`Welcome ${user.name}!`, { exact: true })).toBeVisible();
  const savedSession = await page.context().storageState();
  await user.revokeSessions();
  // Force the same token refresh the SDK performs when its JWT expires.
  await page.evaluate(async () => {
    try { await window.Clerk.session?.getToken({ template: "convex", skipCache: true }); } catch { /* Revoked sessions cannot issue tokens. */ }
  });
  await expect(page.getByText(`Welcome ${user.name}!`, { exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Notes", exact: true })).toHaveCount(0);
  // Restore the original cookies in a fresh page so Clerk's live sign-out
  // redirect cannot race the attempt to re-enter the protected route.
  const restoredPage = await newVisitor({ storageState: savedSession });
  await restoredPage.goto("/app");
  await expect(restoredPage.getByRole("navigation", { name: "Main navigation" }).getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  await expect(restoredPage.getByRole("heading", { name: "Notes", exact: true })).toHaveCount(0);
  await expect(restoredPage.getByText(`Welcome ${user.name}!`, { exact: true })).toHaveCount(0);
});

test("signed-out application navigation preserves the requested destination and stays public at sign-in", { tag: "@critical" }, async ({ page }) => {
  await page.goto("/app?tab=profile");
  // The app's own page, not Clerk's hosted Account Portal on another origin.
  await expect(page).toHaveURL((url) => url.href.startsWith(`${appUrl}/sign-in?`));
  const returnTo = new URL(page.url()).searchParams.get("redirect_url");
  expect(returnTo).toBe(`${appUrl}/app?tab=profile`);
  await appReady(page);
  await expect(page.getByRole("heading", { name: "Notes", exact: true })).toHaveCount(0);
  await page.goto("/sign-in?redirect_url=https%3A%2F%2Fevil.example%2Fapp");
  await expect(page).toHaveURL("/sign-in");
});

test("separate users provision on first sign-in and account switching never keeps the previous protected identity", { tag: "@critical" }, async ({ page, createUser, newVisitor }) => {
  const alice = await createUser();
  const bob = await createUser();
  const other = await newVisitor();

  await test.step("each account is provisioned by its first signed-in visit", async () => {
    // Through Clerk, without the webhook a local backend can't receive. Pro comes
    // after, since granting it would provision the account first.
    const ids = [];
    for (const [target, user] of [[page, alice], [other, bob]] as const) {
      await target.goto("/");
      await signIn(target, user);
      const client = await convexAs(target);
      await expect.poll(async () => (await client.query(api.account.users.current, {})).status).toBe("ready");
      const current = await client.query(api.account.users.current, {});
      if (current.status !== "ready") throw new Error("Account provisioning did not finish");
      expect(current.user).toEqual({ id: expect.any(String), email: user.email, displayName: user.name });
      ids.push(current.user.id);
      await expect(target.getByRole("alert").filter({ hasText: "Account setup failed" })).toHaveCount(0);
      await billing.grant(user);
    }
    expect(ids[0]).not.toBe(ids[1]);
  });

  await test.step("two browsers show their own accounts", async () => {
    await page.goto("/app");
    await expect(page.getByText(`Welcome ${alice.name}!`, { exact: true })).toBeVisible();
    await other.goto("/app");
    await expect(other.getByText(`Welcome ${bob.name}!`, { exact: true })).toBeVisible();
    await expect(page.getByText(`Welcome ${alice.name}!`, { exact: true })).toBeVisible();
  });

  await test.step("switching accounts in one document shows only the new account", async () => {
    // The shared development instance allows one active session. Switch accounts
    // through sign-out/sign-in without reloading the page or query cache. Sign-out
    // leaves the protected route, so return to it through client-side navigation.
    const firstSession = await page.evaluate(() => window.Clerk.session?.id);
    await page.evaluate(() => { document.documentElement.dataset.accountSwitch = "same-document"; });
    await signOut(page);
    await expect(page.getByText(`Welcome ${alice.name}!`, { exact: true })).toHaveCount(0);
    await signIn(page, bob);
    await page.getByRole("link", { name: "Dashboard", exact: true }).click();
    await expect(page.getByText(`Welcome ${bob.name}!`, { exact: true })).toBeVisible();
    await expect(page.getByText(`Welcome ${alice.name}!`, { exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => window.Clerk.session?.id)).not.toBe(firstSession);
    await signOut(page);
    await signIn(page, alice);
    await page.getByRole("link", { name: "Dashboard", exact: true }).click();
    await expect(page.getByText(`Welcome ${alice.name}!`, { exact: true })).toBeVisible();
    await expect(page.getByText(`Welcome ${bob.name}!`, { exact: true })).toHaveCount(0);
    await expect(page.locator("html")).toHaveAttribute("data-account-switch", "same-document");
  });
});

test("slow Clerk token acquisition shows loading and sends no protected query", async ({ page, createUser, sync }) => {
  const user = await createUser(paid);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await appReady(page);
  await page.evaluate(() => {
    let blocked = true;
    let wrappedSession: string | undefined;
    const pending = new Set<() => void>();
    window.addEventListener("release-auth-test", () => {
      blocked = false;
      for (const resolve of pending) resolve();
    });
    window.Clerk.addListener(({ session }) => {
      if (!session || wrappedSession === session.id) return;
      wrappedSession = session.id;
      const getToken = session.getToken.bind(session);
      session.getToken = async (options) => {
        if (blocked) await new Promise<void>((resolve) => pending.add(resolve));
        return getToken(options);
      };
    });
  });
  await signIn(page, user);
  // The landing page's signed-in pricing waits for Convex instead of showing guest plans.
  if (appConfig.billing) await expect(page.getByRole("status").filter({ hasText: "Loading paid plans…" })).toHaveText("Loading paid plans…");
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Dashboard", exact: true })).toHaveCount(0);
  expect(sync.hasSubscribed("billing/account:status")).toBe(false);
  expect(sync.hasSubscribed("billing/account:application")).toBe(false);
  await page.evaluate(() => window.dispatchEvent(new Event("release-auth-test")));
  if (appConfig.billing) {
    await expect(page.getByRole("button", { name: "Current" })).toBeDisabled();
    expect(sync.hasSubscribed("billing/account:status")).toBe(true);
  }
  await page.getByRole("link", { name: "Dashboard", exact: true }).click();
  await expect(page).toHaveURL(authenticatedDestination);
  await expect(page.getByRole("heading", { name: "Notes", exact: true })).toBeVisible();
  await expect(page.getByText(`Welcome ${user.name}!`, { exact: true })).toBeVisible();
  expect(sync.hasSubscribed("billing/account:application")).toBe(true);
  expect(errors).toEqual([]);
});

test("a restored session waits for Convex validation without signed-out UI, redirects, or protected queries", async ({ page, createUser, sync }) => {
  const user = await createUser(paid);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openAs(page, user, "/app");
  await expect(page.getByText(`Welcome ${user.name}!`, { exact: true })).toBeVisible();
  sync.holdAuthentication();
  // The first load subscribed to the protected query; the reload must not until it is authenticated.
  sync.forgetSubscriptions();
  await page.reload();
  await appReady(page);
  await expect(page.getByRole("status").filter({ hasText: "Connecting your account…" })).toHaveText("Connecting your account…");
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toHaveCount(0);
  await expect(page.getByText(`Welcome ${user.name}!`, { exact: true })).toHaveCount(0);
  expect(page.url()).toBe(`${appUrl}/app`);
  expect(sync.hasSubscribed("billing/account:application")).toBe(false);
  sync.releaseAuthentication();
  await expect(page.getByText(`Welcome ${user.name}!`, { exact: true })).toBeVisible();
  expect(sync.hasSubscribed("billing/account:application")).toBe(true);
  expect(errors).toEqual([]);
});

test("stalled authentication has a recovery state instead of an endless loading screen", async ({ page, createUser, sync }) => {
  const user = await createUser(paid);
  // The fake clock runs the 15-second recovery timeout without waiting it out.
  // It must be installed before the page loads.
  await page.clock.install();
  await openAs(page, user, "/app");
  await expect(page.getByText(`Welcome ${user.name}!`, { exact: true })).toBeVisible();
  // Block authenticated Convex frames while retaining the restored Clerk cookie.
  sync.holdAuthentication();
  await page.reload();
  await expect(page.getByRole("status").filter({ hasText: "Connecting your account…" })).toBeVisible();
  // The server renders the pending state too; its timeout starts once the page hydrates.
  await appReady(page);
  // Well within the minute a Clerk session token lasts.
  await page.clock.fastForward(15_000);
  await expect(page.getByRole("alert").filter({ hasText: "We couldn’t load your account" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open profile menu" })).toBeVisible();
  await expect(page.getByText(`Welcome ${user.name}!`, { exact: true })).toHaveCount(0);
  expect(page.url()).toBe(`${appUrl}/app`);
});
