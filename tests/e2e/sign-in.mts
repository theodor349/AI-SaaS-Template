import { clerk } from "@clerk/testing/playwright";
import type { Page } from "@playwright/test";

/**
 * Signs a test user in on the app page that `page` has open. Clerk's own
 * `clerk.signIn({ emailAddress })` looks the user up and creates a ticket with
 * two calls that are never retried; the test user's `createSignInToken` is one
 * call that waits out the shared development instance's rate limit.
 */
export async function signInWithTicket(page: Page, user: { createSignInToken: (expiresInSeconds: number) => Promise<string> }) {
  const ticket = await user.createSignInToken(300);
  await clerk.signIn({ page, signInParams: { strategy: "ticket", ticket } });
  await page.waitForFunction(() => !!window.Clerk?.user);
}
