import { v } from "convex/values";
import { internalQuery, mutation } from "../lib/functions";
import { DIRECT, isSource, OTHER } from "./source";

// Anyone can open a page with an invented `?ref=`, so a day keeps this many sources
// and counts further new ones as "other".
export const maxSourcesPerDay = 100;
const maxReportRows = 20_000;

// Called by proxy.ts for each visit to a public page. Public because the proxy has no
// identity; a caller can only add one to a total, as opening the page also does. One row
// per day and source is enough up to a few visits a second from one source: Convex
// retries increments that collide.
export const recordVisit = mutation({
  args: { source: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const day = new Date().toISOString().slice(0, 10);
    const rowFor = (name: string) => ctx.db.query("visitCounts")
      .withIndex("by_day_and_source", (q) => q.eq("day", day).eq("source", name))
      .unique();
    let source = isSource(args.source) ? args.source : OTHER;
    let row = await rowFor(source);
    if (!row && source !== DIRECT && source !== OTHER) {
      const today = await ctx.db.query("visitCounts")
        .withIndex("by_day_and_source", (q) => q.eq("day", day))
        .take(maxSourcesPerDay);
      if (today.length === maxSourcesPerDay) {
        source = OTHER;
        row = await rowFor(source);
      }
    }
    if (row) await ctx.db.patch("visitCounts", row._id, { visits: row.visits + 1 });
    else await ctx.db.insert("visitCounts", { day, source, visits: 1 });
    return null;
  },
});

// The maintainer's report, run from the CLI. Both days are optional, inclusive and UTC:
// npx convex run visits/counts:report '{"from":"2027-01-11","to":"2027-01-17"}'
export const report = internalQuery({
  args: { from: v.optional(v.string()), to: v.optional(v.string()) },
  returns: v.object({ total: v.number(), sources: v.array(v.object({ source: v.string(), visits: v.number() })) }),
  handler: async (ctx, { from = "0000-01-01", to = "9999-12-31" }) => {
    for (const day of [from, to]) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error(`Write days as YYYY-MM-DD, not "${day}".`);
    }
    const rows = await ctx.db.query("visitCounts")
      .withIndex("by_day_and_source", (q) => q.gte("day", from).lte("day", to))
      .take(maxReportRows + 1);
    if (rows.length > maxReportRows) throw new Error("Too many rows for one report. Choose a shorter period.");
    let total = 0;
    const sources = new Map<string, number>();
    for (const { source, visits } of rows) {
      total += visits;
      sources.set(source, (sources.get(source) ?? 0) + visits);
    }
    return {
      total,
      sources: [...sources].map(([source, visits]) => ({ source, visits })).sort((a, b) => b.visits - a.visits),
    };
  },
});
