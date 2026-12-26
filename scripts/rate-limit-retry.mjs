import { setTimeout as delay } from "node:timers/promises";

// Margin added to the rejection's retryAfter, so the retry lands after the
// bucket has refilled rather than at the exact moment it may.
const RETRY_MARGIN_MS = 1000;

// Total time a step may spend waiting out rejections. Polar counts requests per
// minute, so one 429 can ask for up to 60 seconds. The timeout of the serial project
// in playwright.config.mts leaves room for this and the rest of the test.
const WAIT_BUDGET_MS = 75_000;

/**
 * Runs a test step that spends a shared Polar budget: the app's own in
 * convex/rateLimits.ts, which rejects with RATE_LIMITED, or the sandbox
 * organization's at Polar, which answers a direct SDK call with 429. Another
 * E2E run on the same organization, or the app's own recovery and webhook
 * reconciliation, may have spent it. Each rejection waits the time it names,
 * plus a margin, and runs the step again, until the next wait would take the
 * total past 75 seconds. Then the last rejection fails the step. Any other
 * error fails it at once.
 * @template T
 * @param {() => Promise<T>} step
 * @param {(ms: number) => Promise<unknown>} [sleep]
 * @returns {Promise<T>}
 */
export async function waitOutRateLimit(step, sleep = delay) {
  let waited = 0;
  for (;;) {
    try {
      return await step();
    } catch (error) {
      const retryAfter = rateLimitWait(error);
      if (retryAfter === null) throw error;
      const wait = retryAfter + RETRY_MARGIN_MS;
      if (waited + wait > WAIT_BUDGET_MS) throw error;
      waited += wait;
      console.warn(`Rate limited: retrying in ${wait} ms (${waited} of ${WAIT_BUDGET_MS} ms waited)`);
      await sleep(wait);
    }
  }
}

/**
 * The milliseconds a rate limit rejection asks to wait, or null for any other
 * error. For a RATE_LIMITED ConvexError this reads the error's data instead of
 * calling retryAfter from convex/lib/errors.ts: Playwright loads that module as
 * CommonJS, so its ConvexError class is not the ESM one the specs' errors are
 * built from, and its instanceof check fails. The Polar SDK's 429 error names
 * its wait in seconds, and may name none.
 * @param {unknown} error
 */
function rateLimitWait(error) {
  if (!(error instanceof Error)) return null;
  if ("statusCode" in error && error.statusCode === 429) {
    return ("retryAfter" in error && typeof error.retryAfter === "number" ? error.retryAfter : 1) * 1000;
  }
  if (error.name !== "ConvexError" || !("data" in error)) return null;
  const { data } = error;
  if (typeof data !== "object" || data === null || !("code" in data) || data.code !== "RATE_LIMITED") return null;
  return "retryAfter" in data && typeof data.retryAfter === "number" ? data.retryAfter : 0;
}
