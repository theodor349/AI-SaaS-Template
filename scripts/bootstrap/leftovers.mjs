import { readdirSync, readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { cgroupProcesses, isBootstrapScope } from "./scope.mjs";

// Every service starts with this run's random ID in its environment, and so does
// everything a service starts, since child processes inherit it.
export const runIdKey = "BOOTSTRAP_RUN_ID";

// Processes whose starting environment holds runId. A process a service starts
// detached, such as the next dev that convex dev starts after its first push, can
// leave its process group and lose its parent, so neither the group nor the
// process table leads to it. Linux exposes each process's starting environment
// in /proc; elsewhere this finds nothing.
export function runProcesses(runId, { procRoot = "/proc" } = {}) {
  if (!runId) return [];
  let entries;
  try { entries = readdirSync(procRoot); }
  catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  const marker = Buffer.from(`\0${runIdKey}=${runId}\0`);
  return entries.filter((entry) => /^\d+$/.test(entry)).filter((pid) => {
    // Another user's process, or one that exited since the listing, cannot be read.
    try { return Buffer.concat([Buffer.from("\0"), readFileSync(`${procRoot}/${pid}/environ`)]).includes(marker); }
    catch { return false; }
  }).map(Number);
}

// What a run can have left behind: the processes carrying its ID, and those
// still in its systemd scope's cgroup, which holds nothing but that run.
export function leftoverProcesses({ scope, runId }) {
  const scoped = isBootstrapScope(scope) ? cgroupProcesses(scope.cgroup) : [];
  return [...new Set([...scoped, ...runProcesses(runId)])];
}

function signalProcess(pid, signal) {
  try { process.kill(pid, signal); }
  catch (error) { if (error.code !== "ESRCH") throw error; }
}

// Stops every leftover process of a run except this one, once its services'
// process groups are stopped, escalating to SIGKILL after graceMs.
export async function sweepRun(run, {
  self = process.pid, processes = leftoverProcesses, signal = signalProcess, graceMs = 5000,
} = {}) {
  const remaining = () => processes(run).filter((pid) => pid !== self);
  const found = remaining();
  if (!found.length) return { stopped: 0, survivors: [] };
  for (const pid of found) signal(pid, "SIGTERM");
  let deadline = Date.now() + graceMs;
  while (Date.now() < deadline && remaining().length) await delay(50);
  for (const pid of remaining()) signal(pid, "SIGKILL");
  deadline = Date.now() + 1000;
  while (Date.now() < deadline && remaining().length) await delay(50);
  const survivors = remaining();
  return { stopped: found.length - survivors.length, survivors };
}
