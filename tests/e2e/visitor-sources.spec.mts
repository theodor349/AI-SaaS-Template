import { randomUUID } from "node:crypto";
import { internal } from "../../convex/_generated/api";
import { admin, allowClerkForms, expect, submitSignUpForm, test } from "./fixtures.mjs";

test("a sign-up counts for the tag of the link the visitor followed, with nothing stored in the browser", async ({ page, signUpEmail }) => {
  // Its own source, so parallel tests' sign-ups don't add to it.
  const tag = `e2e-${randomUUID().slice(0, 8)}`;
  await allowClerkForms(page);
  await page.goto(`/?ref=${tag}`);
  // A detour through another page drops the tag from the address.
  await page.getByRole("navigation", { name: "Legal" }).getByRole("link", { name: "Terms" }).click();
  await expect(page).toHaveURL("/terms");
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  const stored = await page.evaluate(() => JSON.stringify([document.cookie, { ...localStorage }, { ...sessionStorage }]));
  expect(stored).not.toContain(tag);
  await submitSignUpForm(page, signUpEmail());

  // A development stack counts no visits.
  await expect.poll(async () => (await admin.query(internal.acquisition.counts.report, {})).sources.find(({ source }) => source === tag))
    .toEqual({ source: tag, visits: 0, signUps: 1, purchases: 0 });
});
