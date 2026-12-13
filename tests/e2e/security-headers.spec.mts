import type { Page } from "@playwright/test";
import { appConfig } from "../../app.config";
import { allChoices, CONSENT_COOKIE, consentCookieValue } from "../../lib/consent/cookie";
import { appUrl, expect, local, openAs, test } from "./fixtures.mjs";

// Chrome logs every blocked load or eval as a console error naming the policy.
function watchViolations(page: Page) {
  const violations: string[] = [];
  page.on("console", (message) => {
    if (/Content Security Policy/i.test(message.text())) violations.push(message.text());
  });
  return violations;
}

test("pages, routes, and static files carry the security headers", { tag: "@critical" }, async ({ request }) => {
  for (const path of ["/", "/terms", "/sign-in", "/app", "/does-not-exist"]) {
    const response = await request.get(path, { maxRedirects: 0 });
    const headers = response.headers();
    expect(headers["content-security-policy"], path).toContain("frame-ancestors 'none'");
    expect(headers["content-security-policy"], path).toContain(new URL(local.config.env.NEXT_PUBLIC_CONVEX_URL).origin);
    expect(headers["x-frame-options"], path).toBe("DENY");
    expect(headers["x-content-type-options"], path).toBe("nosniff");
    expect(headers["referrer-policy"], path).toBe("strict-origin-when-cross-origin");
    expect(headers["permissions-policy"], path).toContain("camera=()");
    // Bootstrap stacks never send HSTS, in next dev or a production build (next.config.js).
    expect(headers["strict-transport-security"], path).toBeUndefined();
  }
  const icon = await request.get("/icon.svg");
  expect(icon.headers()["x-content-type-options"]).toBe("nosniff");
});

test("signing in, live data, and consented Sentry run without CSP violations", { tag: "@critical" }, async ({ page, context, createUser }) => {
  const violations = watchViolations(page);
  const user = await createUser();
  await page.goto("/sign-in");
  await expect(page.getByRole("button", { name: "Continue", exact: true })).toBeVisible();
  await openAs(page, user, "/account");
  // Profile data arrives over Convex's WebSocket.
  await expect(page.getByLabel("Display name", { exact: true })).not.toHaveValue("");
  if (appConfig.billing) {
    await page.goto("/billing");
    await expect(page.getByRole("heading", { name: "Billing", exact: true })).toBeVisible();
  }

  // With analytics granted, the next page load starts Sentry, which reports the load.
  const envelopes: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/e2e/sentry/api/1/envelope")) envelopes.push(request.url());
  });
  await context.addCookies([{ name: CONSENT_COOKIE, value: consentCookieValue(allChoices(true)), url: appUrl }]);
  await page.goto("/");
  await expect.poll(() => envelopes.length).toBeGreaterThan(0);
  expect(violations).toEqual([]);
});
