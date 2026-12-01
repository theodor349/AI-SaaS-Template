import type { Page } from "@playwright/test";
import { appConfig } from "../../app.config";
import { allChoices, CONSENT_COOKIE, consentCookieValue } from "../../lib/consent/cookie";
import { appReady, appUrl, atWidths, captureEvidence, expect, expectStableLayout, signIn, test, watchForText, type TestUser } from "./fixtures.mjs";

const GRACE_MS = 2000;

const indicator = (page: Page) => page.getByRole("status").filter({ hasText: /Offline…|Reconnecting…/ });

// Opens the landing page once live Convex data has arrived. Its plans come from a
// query; an app without billing has none, so a signed-in visitor's name stands in.
async function openConnected(page: Page, createUser: (options: { plan: "lifetime" }) => Promise<TestUser>) {
  await page.goto("/");
  if (appConfig.billing) {
    await expect(page.getByRole("link", { name: "Choose monthly" })).toBeVisible();
    return;
  }
  const visitor = await createUser({ plan: "lifetime" });
  await signIn(page, visitor);
  await page.getByRole("button", { name: "Open profile menu" }).click();
  await expect(page.getByRole("menu").getByText(visitor.name, { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
}

test("going offline shows the indicator after a grace period and reconnecting hides it at 1280px and 390px", async ({ page, context, createUser }) => {
  await openConnected(page, createUser);
  const heading = page.getByRole("heading", { name: `${appConfig.tagline}.` });
  await atWidths(page, async (width) => {
    const wentOffline = Date.now();
    await expectStableLayout([heading], async () => {
      await context.setOffline(true);
      await expect(indicator(page)).toHaveText("Offline…");
    });
    expect(Date.now() - wentOffline).toBeGreaterThanOrEqual(GRACE_MS - 100);
    const shown = (await indicator(page).locator("p").boundingBox())!;
    if (width < 768) {
      const bar = (await page.getByRole("navigation", { name: "Main navigation" }).boundingBox())!;
      expect(shown.y + shown.height).toBeLessThan(bar.y);
    }
    expect(shown.x + shown.width).toBeLessThanOrEqual(width);
    await captureEvidence(page, `offline-${width}`);

    await context.setOffline(false);
    await expect(indicator(page)).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: "Back online" })).toHaveCount(1);
  });
});

test("the indicator shows and is announced above an open dialog at 1280px and 390px", async ({ page, context }) => {
  await page.goto("/cookies");
  await appReady(page);
  await page.getByRole("button", { name: "Cookie Preferences" }).click();
  await expect(page.getByRole("dialog", { name: "Cookie Preferences" })).toBeVisible();
  // Hit testing skips elements with `pointer-events: none`, so let the indicator take
  // hits to find out what is drawn on top at its center.
  await page.addStyleTag({ content: "[role=status] p { pointer-events: auto !important; }" });

  await atWidths(page, async (width) => {
    await context.setOffline(true);
    const shown = page.getByText("Offline…");
    await expect(shown).toBeVisible();
    await captureEvidence(page, `offline-dialog-${width}`);

    const box = (await shown.boundingBox())!;
    const onTop = await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest("[role=status]"),
      [box.x + box.width / 2, box.y + box.height / 2]);
    expect(onTop).toBe(true);

    // The modal dialog hides the rest of the page from assistive technology; the
    // indicator must stay in the accessibility tree to be announced.
    await expect(indicator(page)).toHaveText("Offline…");
    await context.setOffline(false);
    await expect(indicator(page)).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: "Back online" })).toHaveCount(1);
  });
});

test("a disconnect shorter than the grace period shows nothing", async ({ page, context, createUser }) => {
  // The fake clock runs the grace period without waiting it out.
  await page.clock.install();
  await openConnected(page, createUser);
  const indicatorShown = await watchForText(page, /Offline…|Reconnecting…/);
  // Advance the clock only once the page has seen each change.
  const online = () => page.evaluate(() => navigator.onLine);
  await context.setOffline(true);
  await expect.poll(online).toBe(false);
  await page.clock.runFor(GRACE_MS / 2);
  await context.setOffline(false);
  await expect.poll(online).toBe(true);
  await page.clock.runFor(GRACE_MS * 1.5);
  expect(await indicatorShown()).toBe(false);
});

test("an unreachable backend shows reconnecting while the browser is online, and queries resume", async ({ page, createUser, sync }) => {
  await openConnected(page, createUser);
  const pagePaths = sync.subscriptions();
  expect(pagePaths).not.toHaveLength(0);

  sync.setReachable(false);
  await sync.disconnect();
  await expect(indicator(page)).toHaveText("Reconnecting…");
  const resultsBefore = sync.deliveredResults().length;

  sync.setReachable(true);
  await expect(indicator(page)).toHaveCount(0, { timeout: 60_000 });
  // The reconnected socket subscribes again and the backend delivers fresh results.
  await expect.poll(() => sync.deliveredResults().slice(resultsBefore)).toEqual(expect.arrayContaining(pagePaths));
});

test("a reconnect reports its duration and close reason to Sentry when analytics is granted", async ({ page, context, createUser, sync }) => {
  await context.addCookies([{ name: CONSENT_COOKIE, value: consentCookieValue(allChoices(true)), url: appUrl }]);
  // Bootstrap points browser Sentry at the app's fake ingest route (next.config.js).
  const metricEnvelopes: string[] = [];
  page.on("request", (request) => {
    const body = request.url().includes("/e2e/sentry/api/1/envelope") ? request.postData() ?? "" : "";
    if (body.includes("convex.reconnect.duration")) metricEnvelopes.push(body);
  });
  await openConnected(page, createUser);

  await sync.disconnect({ code: 1011, reason: "e2e cut" });
  // The report waits for the reconnect to stay live, then Sentry flushes its buffer.
  await expect.poll(() => metricEnvelopes.length, { timeout: 30_000 }).toBeGreaterThan(0);
  expect(metricEnvelopes[0]).toContain("e2e cut");
});
