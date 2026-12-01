import type { Page } from "@playwright/test";
import { api, internal } from "../../convex/_generated/api";
import { admin, captureEvidence, convexAs, expect, openAs, test, watchForText } from "./fixtures.mjs";

declare global {
  interface Window { clerkOfflineFailures?: number }
}

const notes = (page: Page) => page.getByRole("region", { name: "Your notes" }).getByRole("listitem");
const note = (page: Page, title: string) => notes(page).filter({ has: page.getByText(title, { exact: true }) });

test("a Pro user creates, edits, pages through, pins, and deletes notes", { tag: "@critical" }, async ({ page, createUser, sync, cleanup }) => {
  const user = await createUser({ plan: "lifetime" });
  await openAs(page, user);

  await test.step("the list owns its skeleton while the page shell and composer stay usable", async () => {
    sync.holdResponses("notes/notes:list");
    await page.goto("/app");
    await expect(page.getByRole("status").filter({ hasText: "Loading notes…" })).toBeAttached();
    await expect(page.getByRole("button", { name: "Add note" })).toBeEnabled();
    await captureEvidence(page, "notes-skeleton");
    sync.releaseResponses();
    await expect(page.getByText("No notes yet")).toBeVisible();
    await captureEvidence(page, "notes-empty");
  });

  await test.step("the server rejects a blank title next to its field, and the draft survives", async () => {
    await page.getByLabel("Title", { exact: true }).fill("   ");
    await page.getByLabel("Note", { exact: true }).fill("Milk and eggs");
    await page.getByRole("button", { name: "Add note" }).click();
    await expect(page.getByText("Give the note a title of up to 200 characters.")).toBeVisible();
    await expect(page.getByLabel("Note", { exact: true })).toHaveValue("Milk and eggs");
  });

  await test.step("adding stays pending, and blocks repeats, until the backend answers", async () => {
    await page.getByLabel("Title", { exact: true }).fill("Groceries");
    sync.holdResponses();
    await page.getByRole("button", { name: "Add note" }).click();
    await expect(page.getByRole("button", { name: "Adding...", exact: true })).toBeDisabled();
    sync.releaseResponses();
    await expect(note(page, "Groceries")).toContainText("Milk and eggs");
    await expect(page.getByLabel("Title", { exact: true })).toHaveValue("");
    await expect(notes(page)).toHaveCount(1);
  });

  await test.step("edit a note", async () => {
    await page.getByRole("button", { name: "Edit Groceries" }).click();
    const editor = page.getByRole("dialog", { name: "Edit note" });
    await editor.getByLabel("Title", { exact: true }).fill("Groceries for Friday");
    await editor.getByRole("button", { name: "Save note" }).click();
    await expect(editor).toHaveCount(0);
    await expect(note(page, "Groceries for Friday")).toBeVisible();
  });

  const client = await convexAs(page);

  await test.step("page through more notes than one page holds", async () => {
    // A loaded page grows with new notes, so reload to start from 20 per page.
    // The second page holds the oldest note.
    for (let i = 1; i <= 20; i++) await client.mutation(api.notes.notes.create, { title: `Note ${i}`, body: "" });
    await page.reload();
    await expect(notes(page)).toHaveCount(20);
    await expect(notes(page).first()).toContainText("Note 20");
    await captureEvidence(page, "notes-loaded");
    await page.getByRole("button", { name: "Load more notes" }).click();
    await expect(notes(page)).toHaveCount(21);
    await expect(notes(page).last()).toContainText("Groceries for Friday");
    await expect(page.getByRole("button", { name: "Load more notes" })).toHaveCount(0);
  });

  await test.step("delete a note", async () => {
    await page.getByRole("button", { name: "Delete Groceries for Friday" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete note" }).click();
    await expect(note(page, "Groceries for Friday")).toHaveCount(0);
    await expect(notes(page)).toHaveCount(20);
  });

  await test.step("pinning stays hidden until the notePinning flag is on for this user", async () => {
    // The flag changes the list's order, so the list starts again from its first page.
    await expect(page.getByRole("button", { name: "Pin Note 1", exact: true })).toHaveCount(0);
    const current = await client.query(api.account.users.current, {});
    if (current.status !== "ready") throw new Error("The test user is not ready");
    const userId = current.user.id;
    await admin.mutation(internal.featureFlags.allowUser, { key: "notePinning", userId });
    cleanup(() => admin.mutation(internal.featureFlags.disallowUser, { key: "notePinning", userId }));
    const pin = page.getByRole("button", { name: "Pin Note 1", exact: true });
    await pin.click();
    await expect(pin).toHaveAttribute("aria-pressed", "true");
    await expect(notes(page).first().getByText("Note 1", { exact: true })).toBeVisible();
    await captureEvidence(page, "notes-pinned");
  });
});

// Opens the editor of a note and types an unsaved title into it.
async function openEditorWithDraft(page: Page) {
  await expect(page.getByText("No notes yet")).toBeVisible();
  await (await convexAs(page)).mutation(api.notes.notes.create, { title: "Groceries", body: "" });
  await page.getByRole("button", { name: "Edit Groceries" }).click();
  const editor = page.getByRole("dialog", { name: "Edit note" });
  await editor.getByLabel("Title", { exact: true }).fill("Groceries for Friday");
  return editor;
}

test("an open note editor survives Convex replacing an expired token", async ({ page, createUser, sync }) => {
  const user = await createUser({ plan: "lifetime" });
  await openAs(page, user, "/app");
  const editor = await openEditorWithDraft(page);

  // Resuming the app after its token expired: the backend rejects the token,
  // and the client fetches a new one while the loaded page stays in place.
  const authPendingShown = await watchForText(page, /Connecting your account…|Checking paid access…/);
  const sent = sync.authentications();
  sync.holdResponses();
  sync.rejectToken();
  await expect.poll(() => sync.authentications()).toBeGreaterThan(sent);
  await captureEvidence(page, "notes-token-refresh");
  await expect(editor.getByLabel("Title", { exact: true })).toHaveValue("Groceries for Friday");

  // A save during the refresh waits for the new token, then goes through.
  await editor.getByRole("button", { name: "Save note" }).click();
  sync.releaseResponses();
  await expect(editor).toHaveCount(0);
  await expect(note(page, "Groceries for Friday")).toBeVisible();
  expect(await authPendingShown()).toBe(false);
});

test("an open note editor survives a token refresh while Clerk is unreachable", async ({ page, context, createUser, sync }) => {
  const user = await createUser({ plan: "lifetime" });
  await openAs(page, user, "/app");
  const editor = await openEditorWithDraft(page);
  const recoveryShown = await watchForText(page, /We couldn.t load your account/);

  // Resuming an offline phone after its token expired: the backend rejects the
  // token and Clerk cannot reach its Frontend API for a new one. @clerk/testing
  // sends Frontend API requests through Node, so going offline alone doesn't block them.
  const unreachable = /\.clerk\.accounts\.dev/;
  await page.route(unreachable, (route) => route.abort("internetdisconnected"));
  await page.evaluate(() => {
    window.clerkOfflineFailures = 0;
    const session = window.Clerk.session!;
    const getToken = session.getToken.bind(session);
    session.getToken = (options) => getToken(options).catch((error: unknown) => {
      if ((error as { code?: string }).code === "clerk_offline") window.clerkOfflineFailures!++;
      throw error;
    });
  });
  const offlineFailures = () => page.evaluate(() => window.clerkOfflineFailures!);
  const sent = sync.authentications();
  sync.rejectToken();
  // Clerk gives up while the browser still reports itself online, then again once it is offline.
  await expect.poll(offlineFailures, { timeout: 30_000 }).toBeGreaterThanOrEqual(1);
  await context.setOffline(true);
  await expect.poll(async () => await recoveryShown() || await offlineFailures() >= 2, { timeout: 30_000 }).toBe(true);
  expect(await recoveryShown()).toBe(false);
  await expect(editor.getByLabel("Title", { exact: true })).toHaveValue("Groceries for Friday");
  await editor.getByRole("button", { name: "Save note" }).click();
  expect(sync.authentications()).toBe(sent);

  // Back online, the client fetches a token and the queued save goes through.
  await page.unroute(unreachable);
  await context.setOffline(false);
  await expect.poll(() => sync.authentications()).toBeGreaterThan(sent);
  await expect(editor).toHaveCount(0);
  await expect(note(page, "Groceries for Friday")).toBeVisible();
  expect(await recoveryShown()).toBe(false);
});
