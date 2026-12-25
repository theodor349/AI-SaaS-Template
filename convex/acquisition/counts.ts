import { v } from "convex/values";
import { internalQuery, mutation, type MutationCtx } from "../lib/functions";
import { DIRECT, isSource, OTHER, UNKNOWN } from "./source";

// Visits, sign-ups and first purchases per UTC day and source. The rows are totals
// with no link to a person, so they outlive a deleted account.

// Anyone can open a page with an invented `?ref=`, so a day keeps this many sources
// and counts further new ones as "other".
export const maxSourcesPerDay = 100;
const maxReportRows = 20_000;

type Metric = "visits" | "signUps" | "purchases";

export function utcDay(time: number) {
  return new Date(time).toISOString().slice(0, 10);
}

// One row per day and source is enough up to a few visits a second from one source:
// Convex retries increments that collide.
export async function count(ctx: Pick<MutationCtx, "db">, metric: Metric, name: string, time: number) {
  const day = utcDay(time);
  const rowFor = (source: string) => ctx.db.query("acquisitionCounts")
    .withIndex("by_day_and_source", (q) => q.eq("day", day).eq("source", source))
    .unique();
  let source = isSource(name) ? name : OTHER;
  let row = await rowFor(source);
  // A purchase can't be invented for free, so it always keeps its source.
  if (!row && metric !== "purchases" && ![DIRECT, OTHER, UNKNOWN].includes(source)) {
    const today = await ctx.db.query("acquisitionCounts")
      .withIndex("by_day_and_source", (q) => q.eq("day", day))
      .take(maxSourcesPerDay);
    if (today.length === maxSourcesPerDay) {
      source = OTHER;
      row = await rowFor(source);
    }
  }
  if (row) await ctx.db.patch("acquisitionCounts", row._id, { [metric]: row[metric] + 1 });
  else await ctx.db.insert("acquisitionCounts", { day, source, visits: 0, signUps: 0, purchases: 0, [metric]: 1 });
}

// Called by proxy.ts for each visit to a public page. Public because the proxy has no
// identity; a caller can only add one to a total, as opening the page also does.
export const recordVisit = mutation({
  args: { source: v.string() },
  returns: v.null(),
  handler: async (ctx, { source }) => {
    await count(ctx, "visits", source, Date.now());
    return null;
  },
});

const totals = { visits: v.number(), signUps: v.number(), purchases: v.number() };

// The maintainer's report, run from the CLI. Both days are optional, inclusive and UTC:
// npx convex run acquisition/counts:report '{"from":"2027-01-11","to":"2027-01-17"}'
export const report = internalQuery({
  args: { from: v.optional(v.string()), to: v.optional(v.string()) },
  returns: v.object({ total: v.object(totals), sources: v.array(v.object({ source: v.string(), ...totals })) }),
  handler: async (ctx, { from = "0000-01-01", to = "9999-12-31" }) => {
    for (const day of [from, to]) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error(`Write days as YYYY-MM-DD, not "${day}".`);
    }
    const rows = await ctx.db.query("acquisitionCounts")
      .withIndex("by_day_and_source", (q) => q.gte("day", from).lte("day", to))
      .take(maxReportRows + 1);
    if (rows.length > maxReportRows) throw new Error("Too many rows for one report. Choose a shorter period.");
    const total = { visits: 0, signUps: 0, purchases: 0 };
    const sources = new Map<string, typeof total>();
    for (const row of rows) {
      const sum = sources.get(row.source) ?? { visits: 0, signUps: 0, purchases: 0 };
      sources.set(row.source, sum);
      for (const into of [total, sum]) {
        into.visits += row.visits;
        into.signUps += row.signUps;
        into.purchases += row.purchases;
      }
    }
    return {
      total,
      sources: [...sources].map(([source, sum]) => ({ source, ...sum }))
        .sort((a, b) => b.purchases - a.purchases || b.signUps - a.signUps || b.visits - a.visits),
    };
  },
});
