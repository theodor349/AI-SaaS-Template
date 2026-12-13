import { appConfig } from "../../app.config";
import { appReady, authenticatedDestination, expect, openAs, signIn, test } from "./fixtures.mjs";

// The page the profile menu opens: Billing, or the privacy policy in an app without billing.
const menuPage = appConfig.billing
  ? { label: "Billing", path: "/billing" }
  : { label: "Privacy Policy", path: "/privacy" };

test("the profile menu navigates without leaving history entries, opens cookie preferences, and signs out", async ({ page, createUser }) => {
  const user = await createUser();
  await openAs(page, user, "/account");
  const trigger = page.getByRole("button", { name: "Open profile menu" });
  const menu = page.getByRole("menu");
  const dialog = page.getByRole("dialog", { name: "Cookie Preferences" });

  await test.step("the menu closes on an outside click or Escape", async () => {
    await trigger.click();
    await expect(menu.getByText(user.email, { exact: true })).toBeVisible();
    // Clicking outside must reach the input without restoring avatar focus.
    const displayName = page.getByLabel("Display name", { exact: true });
    await expect(displayName).toBeEnabled();
    await displayName.click();
    await expect(menu).toHaveCount(0);
    await expect(displayName).toBeFocused();
    await expect(trigger).not.toBeFocused();
    await trigger.click();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });

  await test.step("the menu's history entry gives way to the page it opens", async () => {
    await trigger.click();
    if (!appConfig.billing) await expect(page.getByRole("menuitem", { name: "Billing" })).toHaveCount(0);
    await page.getByRole("menuitem", { name: menuPage.label, exact: true }).click();
    await expect(page).toHaveURL(menuPage.path);
    await expect(page.getByRole("heading", { name: menuPage.label, exact: true })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL("/account");
    await trigger.click();
    await expect(menu).toBeVisible();
    await page.goBack();
    await expect(menu).toHaveCount(0);
    await expect(page).toHaveURL("/account");
  });

  await test.step("cookie preferences open from the menu and return focus", async () => {
    await trigger.click();
    await page.getByRole("menuitem", { name: "Cookie Preferences" }).click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("switch", { name: "Essential" })).toBeChecked();
    await expect(dialog.getByRole("switch", { name: "Essential" })).toBeDisabled();
    await dialog.getByRole("button", { name: "Save preferences", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });

  await test.step("signing out leaves cookie preferences on the policy pages", async () => {
    await trigger.click();
    await page.getByRole("menuitem", { name: "Sign out", exact: true }).click();
    await expect(page).toHaveURL("/");
    await expect(trigger).toHaveCount(0);
    await page.goto("/cookies");
    const cookieButton = page.getByRole("button", { name: "Cookie Preferences" });
    await cookieButton.click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Save preferences", exact: true }).click();
    await expect(cookieButton).toBeFocused();
  });
});

test("failed Convex authentication keeps Dashboard reachable without exposing protected content", async ({ page, createUser }) => {
  const user = await createUser();
  await page.goto("/");
  await appReady(page);
  await page.evaluate(() => {
    let wrappedSession: string | undefined;
    window.Clerk.addListener(({ session }) => {
      if (!session || wrappedSession === session.id) return;
      wrappedSession = session.id;
      const getToken = session.getToken.bind(session);
      session.getToken = async (options) => {
        if (options?.template === "convex") return null;
        return getToken(options);
      };
    });
  });
  await signIn(page, user);
  const recovery = page.getByRole("alert").filter({ hasText: "We couldn’t load your account" });
  // On the landing page, the plans are what wait for the account.
  if (appConfig.billing) await expect(recovery).toBeVisible();
  await expect(page.getByRole("link", { name: "Dashboard", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Dashboard", exact: true }).click();
  await expect(page).toHaveURL(authenticatedDestination);
  await expect(recovery).toBeVisible();
  await expect(page.getByRole("heading", { name: "Notes", exact: true })).toHaveCount(0);
});

test("a link shows progress on the navigation bar until a slow page arrives", async ({ page }) => {
  // Holds the router's requests for the privacy page, as a slow network would.
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route((url) => url.pathname === "/privacy", async (route) => {
    if (route.request().headers()["rsc"] === "1") await held;
    await route.continue();
  });
  await page.goto("/");
  await appReady(page);
  const progress = page.getByRole("progressbar", { name: "Loading page" });

  await page.getByRole("navigation", { name: "Legal" }).getByRole("link", { name: "Privacy" }).click();
  await expect(progress).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).not.toHaveText("Privacy Policy");

  release();
  await expect(page.getByRole("heading", { name: "Privacy Policy", exact: true })).toBeVisible();
  await expect(progress).toHaveCount(0);
});
