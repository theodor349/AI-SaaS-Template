import type { BrowserContext, Page, Request } from "@playwright/test";
import { CONSENT_COOKIE, CONSENT_MAX_AGE_SECONDS } from "../../lib/consent/cookie";
import { appUrl, atWidths, captureEvidence, clearCrash, expect, local, requestCrash, test } from "./fixtures.mjs";

// Every test here starts as a first-time visitor.
test.use({ storageState: { cookies: [], origins: [] } });

// Bootstrap points browser Sentry at the app's fake ingest route (next.config.js).
// Development chunks of the SDK are named after its @sentry packages; the app's own
// tiny loader stub for lib/sentry/browser.ts may be fetched early and doesn't count.
function watchSentry(page: Page) {
  const requests: Request[] = [];
  page.on("request", (request) => {
    if (/sentry/i.test(request.url()) && !request.redirectedFrom()) requests.push(request);
  });
  const envelopes = () => requests.filter((request) => request.url().includes("/e2e/sentry/api/1/envelope"));
  return {
    code: () => requests.filter((request) => /\/_next\/static\/.*(@|%40)sentry/.test(request.url())),
    envelopes,
    /** The reports of client crashes, or only of the crash that `crashOnClient` gave this name. */
    crashReports: (crash = "") => envelopes().filter((request) => {
      const body = request.postData() ?? "";
      return body.includes('"type":"event"') && body.includes("E2E client crash") && body.includes(`crash=${crash}`);
    }),
  };
}

function banner(page: Page) {
  return page.getByRole("region", { name: /^Cookies on/ });
}

// The guest controls render after hydration and Clerk load, by which time a banner would show.
async function hydrated(page: Page) {
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
}

// Client-side navigation keeps the page, and so the running services, alive.
async function navigate(page: Page, path: string) {
  await page.evaluate((target) => (window as unknown as { next: { router: { push: (href: string) => void } } }).next.router.push(target), path);
}

// Renders a client error into the page's error boundary. The name goes into the
// page's address, which a report of the crash carries.
async function crashOnClient(page: Page, context: BrowserContext, name: string) {
  await requestCrash(context, "client");
  await navigate(page, `/e2e/crash?crash=${name}`);
  await expect(page.getByRole("heading", { name: "Something broke. Just a little." })).toBeVisible();
  await clearCrash(context);
}

async function setAnalytics(page: Page, granted: boolean) {
  await navigate(page, "/cookies");
  await page.getByRole("button", { name: "Cookie Preferences" }).click();
  const dialog = page.getByRole("dialog", { name: "Cookie Preferences" });
  await expect(dialog.getByRole("switch", { name: "Essential" })).toBeChecked();
  await expect(dialog.getByRole("switch", { name: "Essential" })).toBeDisabled();
  const analytics = dialog.getByRole("switch", { name: "Analytics" });
  await expect(analytics).toBeChecked({ checked: !granted });
  await analytics.click();
  await dialog.getByRole("button", { name: "Save preferences" }).click();
  await expect(dialog).toHaveCount(0);
}

test("the banner leaves the cookie page usable at 1280px and 390px", async ({ page }) => {
  await page.goto("/cookies");
  const dialog = page.getByRole("dialog", { name: "Cookie Preferences" });
  await atWidths(page, async (width) => {
    await expect(banner(page)).toBeVisible();
    await expect(page.getByRole("cell", { name: "__client_uat" })).toBeVisible();
    await captureEvidence(page, `cookies-banner-${width}`);
    await page.getByRole("button", { name: "Cookie Preferences" }).click();
    await expect(dialog.getByRole("list", { name: "Analytics services" })).toContainText("Sentry");
    await captureEvidence(page, `preferences-${width}`);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(banner(page)).toBeVisible();
  });
});

test("Reject all never loads Sentry and is remembered", { tag: "@critical" }, async ({ page, context }) => {
  const sentry = watchSentry(page);
  await page.goto("/cookies");
  await banner(page).getByRole("button", { name: "Reject all" }).click();
  await expect(banner(page)).toHaveCount(0);

  const cookie = (await context.cookies(appUrl)).find(({ name }) => name === CONSENT_COOKIE);
  expect(cookie).toMatchObject({ sameSite: "Lax", secure: appUrl.startsWith("https:") });
  expect(cookie!.expires - Date.now() / 1000).toBeGreaterThan(CONSENT_MAX_AGE_SECONDS - 60);
  expect(cookie!.expires - Date.now() / 1000).toBeLessThanOrEqual(CONSENT_MAX_AGE_SECONDS);

  await crashOnClient(page, context, "rejected");
  // A granted choice loads Sentry as soon as the page has read it, which a
  // hydrated page has. The watch holds every request since the test began.
  await page.goto("/");
  await hydrated(page);
  await expect(banner(page)).toHaveCount(0);
  expect(sentry.code().map((request) => request.url())).toEqual([]);
  expect(sentry.envelopes()).toEqual([]);
});

test("Accept all starts Sentry, which reports client errors, and is remembered", { tag: "@critical" }, async ({ page, context }) => {
  const sentry = watchSentry(page);
  await page.goto("/");
  await expect(banner(page)).toBeVisible();
  await captureEvidence(page, "landing-banner");
  await banner(page).getByRole("button", { name: "Accept all" }).click();
  await expect(banner(page)).toHaveCount(0);
  await expect.poll(() => sentry.code().length).toBeGreaterThan(0);

  await crashOnClient(page, context, "accepted");
  await expect.poll(() => sentry.crashReports().length).toBe(1);
  expect(sentry.crashReports()[0].postData()).toContain(`"environment":"${local.config.id}"`);

  await page.goto("/");
  await hydrated(page);
  await expect(banner(page)).toHaveCount(0);
  await crashOnClient(page, context, "remembered");
  await expect.poll(() => sentry.crashReports().length).toBe(2);
});

test("withdrawing analytics stops Sentry in the same page, and granting it again restarts it", async ({ page, context }) => {
  const sentry = watchSentry(page);
  await page.goto("/cookies");
  await banner(page).getByRole("button", { name: "Accept all" }).click();
  await expect.poll(() => sentry.code().length).toBeGreaterThan(0);
  await page.evaluate(() => { (window as unknown as { samePage: boolean }).samePage = true; });

  await setAnalytics(page, false);
  await crashOnClient(page, context, "withdrawn");

  // Sentry sends a report as soon as it catches the error, so a report of the
  // withdrawn crash would be here before the report of the later one.
  await setAnalytics(page, true);
  await crashOnClient(page, context, "granted-again");
  await expect.poll(() => sentry.crashReports("granted-again").length).toBe(1);
  expect(sentry.crashReports("withdrawn")).toEqual([]);
  expect(sentry.crashReports()).toHaveLength(1);
  expect(await page.evaluate(() => (window as unknown as { samePage?: boolean }).samePage)).toBe(true);
});
