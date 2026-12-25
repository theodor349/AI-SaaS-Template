import { defineConfig, devices } from "@playwright/test";
import { resolveLocalTestConfig } from "./scripts/local-test-config.mjs";
import { allChoices, CONSENT_COOKIE, CONSENT_MAX_AGE_SECONDS, consentCookieValue } from "./lib/consent/cookie";

const { config, env } = resolveLocalTestConfig();
process.env.CLERK_SECRET_KEY = env.CLERK_SECRET_KEY;
process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY = env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;

// Tests start with optional cookies rejected so the consent banner stays out of their
// way; tests/e2e/consent.spec.mts starts without a choice.
const appUrl = new URL(config.env.APP_URL);
const consentRejected = {
  name: CONSENT_COOKIE, value: consentCookieValue(allChoices(false)), domain: appUrl.hostname, path: "/",
  expires: Math.floor(Date.now() / 1000) + CONSENT_MAX_AGE_SECONDS, httpOnly: false,
  secure: appUrl.protocol === "https:", sameSite: "Lax" as const,
};

// Tests that spend the Polar sandbox budget: @polar opens a real checkout, and
// @serial reaches the sandbox some other way. They run one at a time: in parallel
// they spend the app's sandbox Polar budget in convex/rateLimits.ts and fail with
// RATE_LIMITED, and other worktrees share the organization's limit too. Every
// other test mocks checkout or publishes fixture billing state, which never
// reaches Polar, so it runs in parallel.
const sandboxTests = /@polar|@serial/;

export default defineConfig({
  testDir: "./tests/e2e",
  globalSetup: "./tests/e2e/global-setup.mts",
  // Every test creates its own users and data, so specs run in parallel. More
  // workers would load the machine that other worktrees and CI share.
  workers: 3,
  // Serial first, so its chain starts while the other workers take the rest.
  projects: [
    // The longer timeout covers the 75 seconds a step may wait out Polar's rate limit;
    // see scripts/rate-limit-retry.mjs.
    { name: "serial", grep: sandboxTests, workers: 1, timeout: 165_000 },
    { name: "parallel", grepInvert: sandboxTests },
  ],
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 30_000 },
  // Steps show which phase of a test was slow or failed. A failed test also
  // prints what it left on screen; see tests/e2e/failure-report.mts.
  reporter: [["list", { printSteps: true }]],
  outputDir: ".playwright/results",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: config.env.APP_URL,
    storageState: { cookies: [consentRejected], origins: [] },
    // A production build registers the offline page's service worker, which next dev
    // never does. Blocked so navigation and request routing work the same in both.
    serviceWorkers: "block",
    // Clerk testing/session tokens must not end up in recorded network artifacts.
    trace: "off",
    screenshot: "off",
    // Opt-in PR evidence; see tests/e2e/evidence.mts.
    video: process.env.E2E_EVIDENCE ? "on" : "off",
  },
});
