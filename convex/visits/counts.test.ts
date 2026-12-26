import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import schema from "../schema";
import { modules } from "../test.setup";
import { maxSourcesPerDay } from "./counts";

const setup = () => convexTest(schema, modules);
type Test = ReturnType<typeof setup>;
const visit = (t: Test, source: string) => t.mutation(api.visits.counts.recordVisit, { source });
const report = (t: Test, period: { from?: string; to?: string } = {}) => t.query(internal.visits.counts.report, period);

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers({ now: Date.UTC(2027, 0, 11, 12), toFake: ["Date"] });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

test("the report adds up a period's days by source", async () => {
  const t = setup();
  await visit(t, "x");
  await visit(t, "reddit");
  await visit(t, "reddit");
  vi.setSystemTime(Date.UTC(2027, 0, 12, 1));
  await visit(t, "reddit");

  expect(await report(t)).toEqual({ total: 4, sources: [{ source: "reddit", visits: 3 }, { source: "x", visits: 1 }] });
  expect((await report(t, { to: "2027-01-11" })).total).toBe(3);
  expect((await report(t, { from: "2027-01-12", to: "2027-01-12" })).total).toBe(1);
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
  expect(total).toBe(maxSourcesPerDay + 24);
  // The capped sources, plus "other" and "direct".
  expect(sources).toHaveLength(maxSourcesPerDay + 2);
  expect(sources).toContainEqual({ source: "reddit", visits: 2 });
  expect(sources).toContainEqual({ source: "other", visits: 22 });
  expect(sources).toContainEqual({ source: "direct", visits: 1 });
});
