import { spawn } from "node:child_process";
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { activityKey, idleDeadline, lastRequestAt } from "./idle.mjs";
import { runIdKey } from "./leftovers.mjs";
import { reclaim } from "./reclaim.mjs";
import { isVerifiedSupervisor, liveStatuses, readState, timestamped } from "./state.mjs";

// Starts the run's watchdog, a separate process that ends the run when the
// supervisor can't end it itself:
// - When the supervisor exits without its shutdown, such as after SIGKILL or an
//   OOM kill, the watchdog reclaims the services and routes the state file
//   records, as pnpm bootstrap:stop would.
// - Given idleMs, once the app has had no request for that long, it sends the
//   supervisor SIGUSR2, which stops the run, and kills a supervisor that hasn't
//   exited within graceMs. Its timer runs outside the supervisor's event loop,
//   so a supervisor stuck in a loop still stops.
// It notices the supervisor's exit as the end of its stdin, a pipe the kernel
// closes however the supervisor exits. Node opens the pipe close-on-exec, so no
// service holds it open. It runs in its own process group, so a signal to the
// supervisor's group doesn't reach it. The supervisor calls stop() before its own
// cleanup finishes; onExit reports any other exit.
export function startWatchdog(spec, { onExit } = {}) {
  const env = { ...process.env };
  // It is not a service, so sweeping the run's processes must not count it.
  delete env[runIdKey];
  delete env[activityKey];
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), JSON.stringify(spec)], {
    detached: true, stdio: ["pipe", "ignore", "ignore"], env,
  });
  child.stdin.on("error", () => {});
  let stopping = false;
  const exited = new Promise((resolveExit) => {
    child.once("error", (error) => resolveExit({ error }));
    child.once("exit", (code, signal) => resolveExit({ code, signal }));
  });
  void exited.then((exit) => { if (!stopping) onExit?.(exit); });
  return {
    pid: child.pid,
    async stop() {
      stopping = true;
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGTERM");
        const timeout = new AbortController();
        await Promise.race([exited, delay(2000, undefined, { signal: timeout.signal }).then(() => child.kill("SIGKILL"), () => {})]);
        timeout.abort();
      }
      await exited;
      child.stdin.destroy();
    },
  };
}

function signalSupervisor(spec, signal) {
  if (!isVerifiedSupervisor(spec)) return false;
  process.kill(spec.pid, signal);
  return true;
}

// Runs in the watchdog process until the supervisor has exited and any run it
// left behind is reclaimed. spec comes from startWatchdog().
export async function watch(spec, { input = process.stdin, log }) {
  let exited = false;
  const supervisorExit = new Promise((resolveExit) => {
    for (const event of ["end", "close", "error"]) input.once(event, resolveExit);
    input.resume();
  }).then(() => { exited = true; });
  const timeout = new AbortController();
  const wait = (ms) => Promise.race([supervisorExit, delay(ms, undefined, { signal: timeout.signal }).catch(() => {})]);
  let idleStop;
  try {
    while (spec.idleMs && !exited) {
      const lastRequest = lastRequestAt(spec.activityFile);
      if (Date.now() >= Date.parse(idleDeadline({ startedAt: spec.startedAt, lastRequestAt: lastRequest, idleMs: spec.idleMs }))) {
        idleStop = { at: new Date().toISOString(), ...lastRequest && { lastRequestAt: lastRequest } };
        break;
      }
      await wait(spec.checkMs);
    }
    if (idleStop && !exited && signalSupervisor(spec, "SIGUSR2")) {
      await wait(spec.graceMs);
      if (!exited && isVerifiedSupervisor(spec)) {
        log(`Bootstrap supervisor ${spec.pid} did not stop within ${spec.graceMs / 1000}s of the idle stop; killing it.`);
        signalSupervisor(spec, "SIGKILL");
      }
    }
    await supervisorExit;
  } finally {
    timeout.abort();
  }
  // A supervisor that finished its own shutdown recorded a final status first.
  // The closed pipe proves it exited, even while it is still a zombie.
  const recorded = readState(spec.stateFile);
  if (recorded?.pid !== spec.pid || recorded.processStart !== spec.processStart || !liveStatuses.includes(recorded.status)) return;
  await reclaim(spec.stateFile, recorded, { log, warn: log, ...idleStop && { record: { idleStop } } });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const spec = JSON.parse(process.argv[2]);
  const log = (message) => {
    try { appendFileSync(spec.logFile, timestamped(message)); }
    catch { /* a removed worktree has no log left */ }
  };
  watch(spec, { log })
    .catch((error) => log(`Bootstrap watchdog: ${error.message}`))
    .finally(() => process.exit());
}
