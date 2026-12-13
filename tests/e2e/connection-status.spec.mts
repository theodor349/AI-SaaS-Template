import type { Page } from "@playwright/test";
import { appConfig } from "../../app.config";
import { expect, signIn, test, type TestUser } from "./fixtures.mjs";

// The grace period before the indicator shows, and a disconnect that ends within
// it, are covered by components/layout/connection-status.test.tsx.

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
