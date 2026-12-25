import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import { parseClerkProfile } from "../account/clerk";
import schema from "../schema";
import { modules } from "../test.setup";
import { maxSourcesPerDay } from "./counts";

function setup() {
  const t = convexTest(schema, modules);
  rateLimiterTest.register(t);
  return t;
}
type Test = ReturnType<typeof setup>;
const visit = (t: Test, source: string) => t.mutation(api.acquisition.counts.recordVisit, { source });
const report = (t: Test, period: { from?: string; to?: string } = {}) => t.query(internal.acquisition.counts.report, period);

beforeEach(() => {
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", "https://clerk.example");
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers({ now: Date.UTC(2027, 0, 11, 12), toFake: ["Date"] });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

// Creates a user from a Clerk payload, as the webhook and first sign-in both do.
function signUp(t: Test, id: string, metadata?: unknown) {
  const profile = parseClerkProfile({
    id, updated_at: 1, primary_email_address_id: "e", email_addresses: [{ id: "e", email_address: `${id}@example.com` }],
    unsafe_metadata: metadata,
  });
  return t.mutation(internal.account.users.syncProfile, { profile, eventAt: 1 });
}

test("the report adds up a period's days by source", async () => {
  const t = setup();
  await visit(t, "reddit");
  await visit(t, "reddit");
  vi.setSystemTime(Date.UTC(2027, 0, 12, 1));
  await visit(t, "reddit");
  await visit(t, "x");

  expect(await report(t)).toEqual({
    total: { visits: 4, signUps: 0, purchases: 0 },
    sources: [{ source: "reddit", visits: 3, signUps: 0, purchases: 0 }, { source: "x", visits: 1, signUps: 0, purchases: 0 }],
  });
  expect((await report(t, { to: "2027-01-11" })).total.visits).toBe(2);
  expect((await report(t, { from: "2027-01-12", to: "2027-01-12" })).total.visits).toBe(2);
  await expect(report(t, { from: "11-01-2027" })).rejects.toThrow("YYYY-MM-DD");
});

test("invented sources can't fill the table or hide the ones already counted", async () => {
  const t = setup();
  await visit(t, "reddit");
  for (let i = 0; i < maxSourcesPerDay + 20; i++) await visit(t, `fake-${i}`);
  await visit(t, "reddit");
  await visit(t, "direct");
  await visit(t, "Jane <jane@example.com>");

  const { total, sources } = await report(t);
  expect(total.visits).toBe(maxSourcesPerDay + 24);
  // The capped sources, plus "other" and "direct".
  expect(sources).toHaveLength(maxSourcesPerDay + 2);
  expect(sources).toContainEqual({ source: "reddit", visits: 2, signUps: 0, purchases: 0 });
  expect(sources).toContainEqual({ source: "other", visits: 22, signUps: 0, purchases: 0 });
  expect(sources).toContainEqual({ source: "direct", visits: 1, signUps: 0, purchases: 0 });
});

test("a sign-up counts once for its source, and later profile updates can't change it", async () => {
  const t = setup();
  await signUp(t, "alice", { signUpSource: "reddit" });
  await signUp(t, "alice", { signUpSource: "x" });
  await t.mutation(internal.account.users.syncProfile, { profile: { clerkId: "alice", email: "a@example.com", updatedAt: 5, signUpSource: "x" }, eventAt: 5 });
  // Without metadata, and with metadata a browser made up.
  await signUp(t, "bob");
  await signUp(t, "carol", { signUpSource: "carol@example.com" });
  await signUp(t, "dave", { signUpSource: { nested: true } });

  expect((await report(t)).sources).toEqual([
    { source: "unknown", visits: 0, signUps: 3, purchases: 0 },
    { source: "reddit", visits: 0, signUps: 1, purchases: 0 },
  ]);
  const users = await t.run((ctx) => ctx.db.query("users").collect());
  expect(users.map((user) => user.signUpSource)).toEqual(["reddit", undefined, undefined, undefined]);
});

test("erasing an account removes its source and keeps the totals", async () => {
  const t = setup();
  await signUp(t, "alice", { signUpSource: "reddit" });
  const lease = Date.now() + 60_000;
  const { userId, requestId } = await t.run(async (ctx) => {
    const user = (await ctx.db.query("users").first())!;
    await ctx.db.patch("users", user._id, { lifecycle: "deletion_requested" });
    return { userId: user._id, requestId: await ctx.db.insert("accountLifecycleRequests", {
      userId: user._id, source: "user", requestedAt: 1, status: "pending", leaseUntil: lease, erasing: true,
    }) };
  });
  expect(await t.mutation(internal.account.lifecycle.erase, { requestId, lease })).toBe(true);
  expect(await t.run((ctx) => ctx.db.get("users", userId))).not.toHaveProperty("signUpSource");
  expect((await report(t)).total.signUps).toBe(1);
});
