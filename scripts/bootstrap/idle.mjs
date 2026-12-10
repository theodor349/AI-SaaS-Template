import { statSync } from "node:fs";

// A detached run stops itself after this long without a request to its app.
export const idleStopHours = 2;
export const idleStopMs = idleStopHours * 60 * 60 * 1000;

// Services get the run's activity file in this variable; request-activity.mjs updates it.
export const activityKey = "BOOTSTRAP_ACTIVITY_FILE";

// When the app last handled a request, as an ISO time, or undefined when it never has.
export function lastRequestAt(file) {
  try { return statSync(file).mtime.toISOString(); }
  catch { return undefined; }
}

// The time a run stops unless a request arrives first: idleMs after its last
// request, or after it started when no request has come since.
export function idleDeadline({ startedAt, lastRequestAt: last, idleMs = idleStopMs }) {
  const since = Math.max(Date.parse(startedAt), last ? Date.parse(last) : 0);
  return new Date(since + idleMs).toISOString();
}

// For the log and pnpm bootstrap:status, from the idleStop a stopped run records.
export function describeIdleStop({ at, lastRequestAt: last }) {
  return `Stopped at ${at} after ${idleStopHours} hours without a request to the app${last ? ` (last request at ${last})` : ""}.`;
}
