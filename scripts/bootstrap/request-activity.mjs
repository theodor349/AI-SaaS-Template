import { subscribe } from "node:diagnostics_channel";
import { writeFileSync } from "node:fs";
import { activityKey } from "./idle.mjs";

// Bootstrap loads this into every Node service with --import. Each HTTP request
// a service's server handles, which in this stack means the Next server, touches
// the run's activity file, and the run's watchdog stops a detached run once that
// file is two hours old. A WebSocket upgrade is not a request here, so an open but
// unused tab holding Next's HMR socket does not keep the stack running. Writes at
// most every 30 seconds per process.
const file = process.env[activityKey];
let writtenAt = 0;
if (file) {
  subscribe("http.server.request.start", () => {
    const now = Date.now();
    if (now - writtenAt < 30_000) return;
    writtenAt = now;
    // A removed worktree has nowhere to record it, and that must not break a request.
    try { writeFileSync(file, `${new Date(now).toISOString()}\n`, { mode: 0o600 }); }
    catch { /* nothing to record */ }
  });
}
