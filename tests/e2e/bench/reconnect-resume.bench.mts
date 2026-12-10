import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { allChoices, CONSENT_COOKIE, consentCookieValue } from "../../../lib/consent/cookie";
import { appUrl, authenticatedDestination, expect, local, openAs, test } from "../fixtures.mjs";

// Measures how long the app takes to show live data again when a user comes back
// to it after the device slept, the case `convex.resume.delay` tracks in Sentry.
// Run it with `pnpm bench:reconnect` while `pnpm bootstrap` runs. Each scenario
// prints a summary line and writes its samples to .playwright/bench/.
//
// Every scenario hides the page for longer than the tracker's minimum absence,
// then cuts the Convex socket the way a sleeping device loses it. While the
// device "sleeps", the backend refuses the client's reconnect attempts, so the
// client's retry backoff grows as it does in production. The page becomes
// visible right after the last refused attempt, and the network comes back a
// moment later, as Wi-Fi does after a laptop or phone wakes.
//
// Two numbers per sample:
// - metric: the `convex.resume.delay` value the app sends to Sentry, from the
//   page becoming visible until the socket is connected and authenticated.
// - data: from the page becoming visible until the first query result arrives.
//   This is what the user waits for, and the tracker can't shorten it by
//   measuring differently.
//
// The client adds random jitter of ±50% to each backoff, so compare medians over
// several trials. RECONNECT_BENCH_TRIALS sets the trials per scenario (default 5).

type Scenario = {
  name: string;
  /** Reconnect attempts the backend refuses before the page becomes visible. */
  refusedAttempts: number;
  /** The backend answers the first token after the network returns as expired. */
  expiredToken?: boolean;
};

const scenarios: Scenario[] = [
  // The socket died during sleep and the network is up at once.
  { name: "dead socket at wake", refusedAttempts: 0 },
  // Production's most common case: about three retries before the data returns.
  { name: "network back after 2 refused attempts", refusedAttempts: 2 },
  // A long sleep: the backoff has reached Convex's 16 second cap.
  { name: "network back after 5 refused attempts", refusedAttempts: 5 },
  { name: "expired token after 2 refused attempts", refusedAttempts: 2, expiredToken: true },
];

const trials = Number(process.env.RECONNECT_BENCH_TRIALS ?? 5);
// Longer than the tracker's 10 second minimum, so the return counts as a resume.
const HIDDEN_MS = 11_000;
// How long after the page becomes visible the backend accepts connections again.
const NETWORK_RETURN_MS = 1_000;
const resultsDir = join(local.config.root, ".playwright/bench");

type Sample = { metricMs: number; dataMs: number; retries: number };

// The browser has no API to hide a page, so the page reads a visibility the test sets.
async function emulateVisibility(page: Page) {
  await page.addInitScript(() => {
    let hidden = false;
    Object.defineProperty(Document.prototype, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
    Object.defineProperty(Document.prototype, "hidden", { configurable: true, get: () => hidden });
    Object.assign(window, {
      setBenchHidden: (value: boolean) => {
        hidden = value;
        document.dispatchEvent(new Event("visibilitychange"));
        return Date.now();
      },
    });
  });
  return (hidden: boolean) => page.evaluate((value) => (window as unknown as { setBenchHidden: (value: boolean) => number }).setBenchHidden(value), hidden);
}

// Browser Sentry sends metrics to bootstrap's fake ingest route (next.config.js).
// Returns the `convex.resume.delay` samples seen so far, with their attributes.
function watchResumeMetrics(page: Page) {
  const samples: Array<{ at: number; value: number; retries: number }> = [];
  page.on("request", (request) => {
    if (!request.url().includes("/e2e/sentry/api/1/envelope")) return;
    for (const line of (request.postData() ?? "").split("\n")) {
      if (!line.includes("convex.resume.delay")) continue;
      const payload = JSON.parse(line) as { items: Array<{ name: string; value: number; timestamp: number; attributes?: Record<string, { value: unknown }> }> };
      for (const item of payload.items.filter((metric) => metric.name === "convex.resume.delay")) {
        samples.push({ at: item.timestamp * 1000, value: item.value, retries: Number(item.attributes?.retries?.value ?? 0) });
      }
    }
  });
  return samples;
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

for (const scenario of scenarios) {
  test(scenario.name, async ({ page, context, createUser, sync }) => {
    await context.addCookies([{ name: CONSENT_COOKIE, value: consentCookieValue(allChoices(true)), url: appUrl }]);
    const setHidden = await emulateVisibility(page);
    const metrics = watchResumeMetrics(page);
    const user = await createUser({ plan: "lifetime" });
    await openAs(page, user, authenticatedDestination);
    await expect.poll(() => sync.firstResultAfter(0)).toBeDefined();

    const samples: Sample[] = [];
    for (let trial = 0; trial < trials; trial++) {
      await test.step(`trial ${trial + 1}`, async () => {
        await setHidden(true);
        // eslint-disable-next-line playwright/no-wait-for-timeout -- the time away is what the benchmark simulates.
        await page.waitForTimeout(HIDDEN_MS);

        let visibleAt: number;
        if (scenario.refusedAttempts === 0) {
          visibleAt = await setHidden(false);
          await sync.disconnect();
        } else {
          sync.setReachable(false);
          const refusedBefore = sync.refusedConnections();
          await sync.disconnect();
          await expect.poll(() => sync.refusedConnections() - refusedBefore, { timeout: 120_000, intervals: [20] })
            .toBeGreaterThanOrEqual(scenario.refusedAttempts);
          visibleAt = await setHidden(false);
          // eslint-disable-next-line playwright/no-wait-for-timeout -- the network returns a moment after the device wakes.
          await page.waitForTimeout(NETWORK_RETURN_MS);
          if (scenario.expiredToken) sync.expireNextToken();
          sync.setReachable(true);
        }

        await expect.poll(() => sync.firstResultAfter(visibleAt), { timeout: 60_000, intervals: [20] }).toBeDefined();
        // The tracker reports once the connection has stayed live for 5 seconds, then Sentry flushes.
        await expect.poll(() => metrics.some((metric) => metric.at >= visibleAt), { timeout: 60_000 }).toBe(true);
        const metric = metrics.find((sample) => sample.at >= visibleAt)!;
        samples.push({ metricMs: metric.value, dataMs: sync.firstResultAfter(visibleAt)! - visibleAt, retries: metric.retries });
      });
    }

    const summary = {
      scenario: scenario.name,
      trials: samples.length,
      medianMetricMs: median(samples.map((sample) => sample.metricMs)),
      medianDataMs: median(samples.map((sample) => sample.dataMs)),
      maxDataMs: Math.max(...samples.map((sample) => sample.dataMs)),
      samples,
    };
    mkdirSync(resultsDir, { recursive: true });
    writeFileSync(join(resultsDir, `${scenario.name.replaceAll(" ", "-")}.json`), `${JSON.stringify(summary, null, 2)}\n`);
    console.log(`${scenario.name}: data median ${seconds(summary.medianDataMs)}, max ${seconds(summary.maxDataMs)}; `
      + `metric median ${seconds(summary.medianMetricMs)} over ${samples.length} trials`);
    expect(samples).toHaveLength(trials);
  });
}
