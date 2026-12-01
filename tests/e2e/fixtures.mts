import { clerk, setupClerkTestingToken } from "@clerk/testing/playwright";
import { test as base, expect, type BrowserContext, type BrowserContextOptions, type Locator, type Page } from "@playwright/test";
import { createPolar } from "@polar-sh/sdk/2026-10";
import { ConvexHttpClient } from "convex/browser";
import type { FunctionReference, OptionalRestArgs } from "convex/server";
import { internal } from "../../convex/_generated/api";
import { resolveAuthenticatedDestination } from "../../lib/auth";
import { E2E_CRASH_COOKIE } from "../../lib/e2e-crash";
import { adminMutation, adminQuery } from "../../scripts/billing-test-admin";
import { billingFixtureIds, billingTestAdmin, leaseBillingFixture, publishBillingSnapshot, seedPaidTestUser } from "../../scripts/billing-test-fixtures.mjs";
import { clerkBackend, createClerkTestUser, deleteClerkUser, testUserEmail, withProviderRetry } from "../../scripts/clerk-test-user.mjs";
import { resolveLocalTestConfig } from "../../scripts/local-test-config.mjs";
import { waitOutRateLimit } from "../../scripts/rate-limit-retry.mjs";
import { interceptConvexSync } from "./convex-sync.mjs";
import { describeFailure, watchErrors } from "./failure-report.mjs";
import { signInWithTicket } from "./sign-in.mjs";

// Everything a spec needs comes from this file: `test` with the fixtures below,
// `expect`, and the helpers. Lint keeps specs from importing the pieces directly,
// so every test creates users, signs in, and cleans up the same way.
// .agents/skills/write-e2e/SKILL.md shows how a spec uses them.

export { expect };
export { openSandboxCheckout } from "./checkout.mjs";
export type { ActionCall } from "./convex-sync.mjs";
export { captureEvidence } from "./evidence.mjs";
export { waitOutRateLimit };

/** This worktree's stack: `local.config` is its generated configuration and `local.env` its credentials. */
export const local = resolveLocalTestConfig();
/** The app's origin. Page navigation and `toHaveURL` take paths; use this for cookies and string comparisons. */
export const appUrl = local.config.env.APP_URL;
/** The path a visitor lands on after signing in. */
export const authenticatedDestination = resolveAuthenticatedDestination(local.env.NEXT_PUBLIC_AUTHENTICATED_DESTINATION);

export type Plan = "monthly" | "yearly" | "lifetime";
export type TestUser = Awaited<ReturnType<typeof createClerkTestUser>>;

type Fixtures = {
  /**
   * Registers a step that runs after the test, pass or fail, in reverse order.
   * Use it for anything the test creates outside the browser.
   */
  cleanup: (step: () => Promise<unknown>) => void;
  /**
   * Creates a Clerk test user that is deleted after the test. With `plan`, the
   * user also has an account with that paid plan; in an app without billing the
   * account alone gives access.
   */
  createUser: (options?: { plan?: Plan; email?: string }) => Promise<TestUser>;
  /** A fresh address for signing up through the UI. Users that hold it are deleted after the test. */
  signUpEmail: () => string;
  /** A page in its own browser context, as a second visitor's browser. */
  newVisitor: (options?: BrowserContextOptions) => Promise<Page>;
  /**
   * The page's Convex connection: hold or replace what the backend sends, answer
   * actions, and see which queries the page subscribed to.
   */
  sync: Awaited<ReturnType<typeof interceptConvexSync>>;
  failureReport: void;
};

// Clerk's testing token routes the page's Clerk requests through Node. A request
// still on its way when the context closes fails there, and Clerk then logs its
// URL, which holds a browser token. So let the running ones finish first.
async function finishRoutes(context: BrowserContext) {
  await Promise.all(context.pages().map((page) => page.unrouteAll({ behavior: "wait" })));
  await context.unrouteAll({ behavior: "wait" });
}

export const test = base.extend<Fixtures>({
  cleanup: async ({}, provide) => {
    const steps: Array<() => Promise<unknown>> = [];
    await provide((step) => { steps.push(step); });
    const failures: unknown[] = [];
    for (const step of steps.reverse()) await step().catch((error: unknown) => failures.push(error));
    if (failures.length === 1) throw failures[0];
    if (failures.length) throw new AggregateError(failures, "Several cleanup steps failed");
  },

  createUser: async ({ cleanup }, provide) => {
    await provide((options = {}) => base.step("create test user", async () => {
      const user = await createClerkTestUser(local, { email: options.email });
      cleanup(() => user.cleanup());
      if (options.plan) await seedPaidTestUser(user, options.plan);
      return user;
    }, { box: true }));
  },

  signUpEmail: async ({ cleanup }, provide) => {
    await provide(() => {
      const email = testUserEmail(local.config);
      cleanup(async () => {
        const client = clerkBackend(local.env);
        for (const user of await clerkUsersWithEmail(email)) await deleteClerkUser(client, user.id);
      });
      return email;
    });
  },

  newVisitor: async ({ browser, cleanup }, provide) => {
    await provide(async (options) => {
      const context = await browser.newContext(options);
      cleanup(async () => {
        await finishRoutes(context);
        await context.close();
      });
      return context.newPage();
    });
  },

  // Nothing is released after the test: waking a held page up as it closes only
  // starts requests that the closing context then cuts off.
  sync: async ({ page }, provide) => {
    await provide(await interceptConvexSync(page));
  },

  failureReport: [async ({ page, context }, provide, testInfo) => {
    const errors = watchErrors(page);
    await provide();
    if (testInfo.status !== testInfo.expectedStatus) {
      console.log(`\n--- What "${testInfo.title}" left behind ---\n${await describeFailure(page, errors, appUrl)}\n---`);
    }
    await finishRoutes(context);
  }, { auto: true }],
});

/**
 * Signs `user` in on the app page that `page` has open. Clerk must have loaded
 * there, so the page has to be one of the app's. `openAs` covers the usual start.
 */
export function signIn(page: Page, user: TestUser) {
  return test.step("sign in", () => signInWithTicket(page, user), { box: true });
}

/** Opens the landing page, signs `user` in there, and then opens `path`. */
export async function openAs(page: Page, user: TestUser, path = "/") {
  await page.goto("/");
  await signIn(page, user);
  if (path !== "/") await page.goto(path);
}

export const signOut = (page: Page) => clerk.signOut({ page });

/**
 * Resolves once Clerk has loaded on the open page. The page has hydrated by
 * then, so a click reaches its handler. A test that waits for live data or a
 * signed-in control doesn't need it.
 */
export const appReady = (page: Page) => clerk.loaded({ page });

/** Lets a test that signs up or in through Clerk's own forms pass its bot protection. */
export const allowClerkForms = (page: Page) => setupClerkTestingToken({ page });

/** The Clerk development users that hold `email`, such as one a test signed up through the UI. */
export async function clerkUsersWithEmail(email: string): Promise<Array<{ id: string }>> {
  const client = clerkBackend(local.env);
  return (await withProviderRetry(() => client.users.getUserList({ emailAddress: [email] }), { idempotent: true })).data;
}

/** A Convex client that calls public functions as the user signed in on `page`. */
export async function convexAs(page: Page) {
  await page.waitForFunction(() => !!window.Clerk?.session);
  const token = await page.evaluate(() => window.Clerk.session!.getToken({ template: "convex" }));
  if (!token) throw new Error("Clerk issued no Convex token for the user signed in on this page.");
  const client = new ConvexHttpClient(local.config.env.NEXT_PUBLIC_CONVEX_URL, { logger: false });
  client.setAuth(token);
  return client;
}

/** A Convex client for public functions that need no user. */
export const publicConvex = new ConvexHttpClient(local.config.env.NEXT_PUBLIC_CONVEX_URL, { logger: false });

const adminClient = billingTestAdmin().client;
/** Calls internal Convex functions on this worktree's backend with its admin key. */
export const admin = {
  query: <Q extends FunctionReference<"query", "internal">>(ref: Q, ...args: OptionalRestArgs<Q>) => adminQuery(adminClient, ref, ...args),
  mutation: <M extends FunctionReference<"mutation", "internal">>(ref: M, ...args: OptionalRestArgs<M>) => adminMutation(adminClient, ref, ...args),
};

// Wraps every method of the client, at any depth, in waitOutRateLimit.
function waitingOutRateLimits<T extends object>(client: T): T {
  return new Proxy(client, {
    get(target, key, receiver) {
      const value: unknown = Reflect.get(target, key, receiver);
      if (typeof value === "function") return (...args: unknown[]) => waitOutRateLimit(() => value.apply(target, args) as Promise<unknown>);
      return typeof value === "object" && value !== null ? waitingOutRateLimits(value) : value;
    },
  });
}

/**
 * The Polar sandbox client. Every worktree and CI run shares the organization's
 * rate limit, so each call waits out a 429. Delete what a test creates with the
 * `cleanup` fixture.
 */
export function polarSandbox() {
  return waitingOutRateLimits(createPolar({ accessToken: local.env.POLAR_ACCESS_TOKEN, environment: "sandbox", organizationId: local.env.POLAR_ORGANIZATION_ID }));
}

function productFor(plan: Plan) {
  const productId = local.env[`POLAR_PRODUCT_${plan.toUpperCase()}`];
  if (!productId) throw new Error("Billing fixtures need configured sandbox products");
  return productId;
}

// Stored billing state ignores a publication older than the one it holds, so
// each publication is stamped later than the last, even within a millisecond.
let lastPublication = 0;

/**
 * Trusted billing state for a test user, published through the same lease,
 * apply, and finish steps as reconciliation with Polar, so pages react as they
 * would to a real payment. Nothing here calls Polar.
 */
export const billing = {
  /** The synthetic Polar IDs of `user`'s billing account. */
  ids: (user: { id: string }) => billingFixtureIds(local, user.id),

  /** Gives `user` paid access, creating the account if this is before their first sign-in. */
  grant: (user: TestUser, plan: Plan = "lifetime") => seedPaidTestUser(user, plan),

  /**
   * Publishes the state of `user`'s subscription, for a user created with a
   * monthly or yearly plan. An active state has an hour of paid time and its
   * paid order; "ended" is a canceled subscription whose time has run out.
   */
  async publish(user: { id: string }, state: {
    plan: "monthly" | "yearly";
    status?: "active" | "ended";
    cancelAtPeriodEnd?: boolean;
    /** The plan the subscription changes to when the paid time ends. */
    nextPlan?: "monthly" | "yearly";
  }) {
    const { customerId, externalId, subscriptionId } = billingFixtureIds(local, user.id);
    const at = lastPublication = Math.max(Date.now(), lastPublication + 1);
    const productId = productFor(state.plan);
    const ended = state.status === "ended";
    const end = ended ? at - 1 : at + 60 * 60_000;
    await publishBillingSnapshot({
      customerId, externalId,
      subscriptions: [{
        id: subscriptionId, productId, status: ended ? "canceled" : "active", start: at - 60_000, end, modifiedAt: at,
        cancelAtPeriodEnd: !ended && (state.cancelAtPeriodEnd ?? false), comped: false,
        ...(state.nextPlan ? { scheduledChange: { model: state.nextPlan, at: end } } : {}),
      }],
      orders: ended ? [] : [{
        id: `fixture-order-${user.id}-${at}`, productId, subscriptionId,
        paid: true, nothingCharged: false, fullyRefunded: false, createdAt: at, modifiedAt: at,
      }],
    });
  },

  /** Ends `user`'s next reconciliation as failed, which the app retries. */
  async failSync(user: { id: string }) {
    const { customerId } = billingFixtureIds(local, user.id);
    const lease = await leaseBillingFixture(customerId);
    await admin.mutation(internal.billing.state.finish, { customerId, version: lease.version, failed: true });
  },
};

/** The widths every screen supports: a desktop and a phone. */
const WIDTHS = [1280, 390];

/** Runs `check` at each supported width, as a named step. The page keeps the last width. */
export async function atWidths(page: Page, check: (width: number) => Promise<void>) {
  for (const width of WIDTHS) {
    await test.step(`at ${width}px`, async () => {
      await page.setViewportSize({ width, height: 900 });
      await check(width);
    });
  }
}

/**
 * Asserts that each element keeps its place and size, within a pixel, while
 * `change` runs. For a skeleton that must reserve its loaded content's space,
 * or a pending label that must not move its button.
 */
export async function expectStableLayout(elements: Locator[], change: () => Promise<void>) {
  const boxes = () => Promise.all(elements.map((element) => element.boundingBox()));
  const before = await boxes();
  await change();
  const after = await boxes();
  for (const [index, box] of before.entries()) {
    expect(box, `element ${index + 1} has no box before the change`).not.toBeNull();
    expect(after[index], `element ${index + 1} has no box after the change`).not.toBeNull();
    for (const side of ["x", "y", "width", "height"] as const) {
      expect(after[index]![side], `${side} of element ${index + 1}`).toBeCloseTo(box![side], 0);
    }
  }
}

let textWatches = 0;

/**
 * Watches the open document for text matching `pattern` from now on, and
 * returns a function that tells whether it has shown. For a state that must
 * never flash, where an assertion at the end would miss it. A new document
 * needs a new watch.
 */
export async function watchForText(page: Page, pattern: RegExp) {
  const key = `e2eTextWatch${textWatches++}`;
  await page.evaluate(({ key, source, flags }) => {
    const text = new RegExp(source, flags);
    const seen = window as unknown as Record<string, boolean>;
    new MutationObserver(() => {
      if (text.test(document.body.innerText)) seen[key] = true;
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  }, { key, source: pattern.source, flags: pattern.flags });
  return () => page.evaluate((key) => (window as unknown as Record<string, boolean>)[key] === true, key);
}

/** The pricing card of `plan`, on the landing and billing pages. */
export function planCard(page: Page, plan: string) {
  return page.locator('[data-slot="card"]').filter({ has: page.getByRole("heading", { name: new RegExp(`^${plan}$`, "i") }) });
}

/**
 * Makes the crash test route fail for this browser: in the page ("page"), the
 * root layout ("layout"), or after hydration ("client"). See lib/e2e-crash.ts.
 */
export const requestCrash = (context: BrowserContext, target: "page" | "layout" | "client") =>
  context.addCookies([{ name: E2E_CRASH_COOKIE, value: target, url: appUrl }]);
export const clearCrash = (context: BrowserContext) => context.clearCookies({ name: E2E_CRASH_COOKIE });
