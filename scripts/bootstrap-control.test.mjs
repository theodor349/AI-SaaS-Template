import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import test from "node:test";
import { describeHeadroomWait, waitDecision } from "./bootstrap-control.mjs";
import { groupMembers, processStart } from "./bootstrap/processes.mjs";
import { reclaim, reclaimStaleRun } from "./bootstrap/reclaim.mjs";
import { leftoverProcesses, runProcesses, sweepRun } from "./bootstrap/leftovers.mjs";
import { cgroupProcesses, isBootstrapScope, ownScope, readOwnCgroup } from "./bootstrap/scope.mjs";
import { createStateRecorder, inspectState, isVerifiedSupervisor, openLog, readCurrentState, readState, writeState } from "./bootstrap/state.mjs";
import { resetTargets } from "./db-reset.mjs";

const temporary = (t, name) => {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), name)));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
};

test("a live status is trusted only while the PID keeps its recorded start time", () => {
  const state = { version: 1, pid: 4242, processStart: "Tue Oct 13 10:00:00 2026", status: "ready" };
  assert.equal(inspectState(state, () => state.processStart).status, "ready");
  assert.deepEqual(inspectState(state, () => null), { ...state, status: "stale", recordedStatus: "ready" });
  assert.equal(inspectState(state, () => "Tue Oct 13 11:00:00 2026").status, "stale");
  assert.equal(inspectState({ ...state, status: "failed" }, () => null).status, "failed");
  assert.equal(inspectState(null).status, "absent");
  assert.equal(isVerifiedSupervisor(state, () => state.processStart), true);
  assert.equal(isVerifiedSupervisor(state, () => "Tue Oct 13 11:00:00 2026"), false);
  assert.equal(isVerifiedSupervisor({ ...state, pid: process.pid }, () => state.processStart), false);
  assert.equal(isVerifiedSupervisor({ ...state, pid: 1 }, () => state.processStart), false);
});

test("a run that finishes between reading its state and checking its PID is not reported as stale", (t) => {
  const file = join(temporary(t, "bootstrap state "), "bootstrap-state.json");
  const state = { version: 1, pid: 4242, processStart: "Tue Oct 13 10:00:00 2026", status: "stopping" };
  writeState(file, state);
  // The supervisor records its final status and exits just after the first read.
  const exitAfterRead = () => {
    writeState(file, { ...state, status: "failed", error: "Example failure." });
    return null;
  };
  assert.deepEqual(readCurrentState(file, exitAfterRead), { ...state, status: "failed", error: "Example failure." });
  assert.equal(readCurrentState(file, () => null).status, "failed");
  writeState(file, state);
  assert.equal(readCurrentState(file, () => null).status, "stale");
});

test("the state file is private, versioned, and never overwritten by another run", (t) => {
  const file = join(temporary(t, "bootstrap state "), "bootstrap-state.json");
  writeState(file, { version: 1, pid: 1234, status: "stopped" });
  const recorder = createStateRecorder(file, { worktreeId: "wt-example" });
  recorder.update({ status: "starting" });
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const claimed = readState(file);
  assert.equal(claimed.pid, process.pid);
  assert.equal(claimed.processStart, processStart(process.pid));
  assert.equal(inspectState(claimed).status, "starting");
  recorder.update({ status: "failed", error: "Example failure." });
  assert.equal(readState(file).error, "Example failure.");
  writeState(file, { ...readState(file), pid: 1234, status: "starting" });
  recorder.update({ status: "stopped" });
  assert.equal(readState(file).pid, 1234);
  writeFileSync(file, JSON.stringify({ version: 2 }));
  assert.throws(() => readState(file), /Unsupported/);
});

test("wait reports this run's result at once but gives a just-launched run time to claim the state", () => {
  const startedAt = 1000;
  const old = { status: "stopped", pid: 1, updatedAt: "old" };
  const decide = (current, now, initial = old) => waitDecision({ current, initial, startedAt, now, timeoutMs: 300000, graceMs: 10000 });
  assert.equal(decide({ status: "ready" }, 1000), "ready");
  assert.equal(decide(old, 2000), "pending");
  assert.equal(decide(old, 11000), "failed");
  assert.equal(decide({ status: "absent" }, 2000, { status: "absent" }), "pending");
  assert.equal(decide({ status: "starting", pid: 2 }, 2000), "pending");
  assert.equal(decide({ status: "failed", pid: 2, updatedAt: "new" }, 2000), "failed");
  assert.equal(decide({ status: "stale", pid: 2, updatedAt: "new" }, 2000, { status: "starting", pid: 2, updatedAt: "new" }), "failed");
  assert.equal(decide({ status: "starting", pid: 2 }, 301000), "timeout");
});

test("db:reset removes database files and the watch env but keeps the deployment identity", (t) => {
  const root = temporary(t, "db reset ");
  const outside = temporary(t, "db reset outside ");
  const deployment = join(root, ".convex/local/default");
  mkdirSync(join(deployment, "convex_local_storage/files"), { recursive: true });
  for (const file of ["config.json", "convex_local_backend.sqlite3", "convex_local_backend.sqlite3-wal"]) writeFileSync(join(deployment, file), "data");
  writeFileSync(join(root, ".env.convex-watch.local"), "CONVEX_SELF_HOSTED_ADMIN_KEY=example\n");
  symlinkSync(outside, join(deployment, "linked"));
  assert.deepEqual(resetTargets(root).map(target => target.slice(root.length + 1)).sort(), [
    ".convex/local/default/convex_local_backend.sqlite3",
    ".convex/local/default/convex_local_backend.sqlite3-wal",
    ".convex/local/default/convex_local_storage",
    ".convex/local/default/linked",
    ".env.convex-watch.local",
  ]);
  assert.equal(readFileSync(join(deployment, "config.json"), "utf8"), "data");
  const linkedRoot = temporary(t, "db reset linked ");
  symlinkSync(join(root, ".convex"), join(linkedRoot, ".convex"));
  assert.throws(() => resetTargets(linkedRoot), /not a directory/);
});

test("reclaiming a stale run signals only groups that still contain a recorded member", async () => {
  // pid ppid pgid: group 200 is intact, 300's member restarted, 400's member moved, 500 is gone.
  const table = "201 1 200\n202 201 200\n301 1 300\n401 1 999\n";
  const starts = { 201: "start 201", 202: "start 202", 301: "restarted", 401: "start 401" };
  const services = [200, 300, 400, 500].map((pgid) => ({ pgid, members: [{ pid: pgid + 1, start: `start ${pgid + 1}` }] }));
  const live = new Set([200, 300, 999]);
  const signals = [];
  const signal = (group, name) => {
    if (name === 0) return live.has(group);
    signals.push([group, name]);
    if (name === "SIGTERM" || name === "SIGKILL") live.delete(group);
    return true;
  };
  const routes = [{ port: 51000, target: "http://127.0.0.1:20000" }];
  const result = await reclaimStaleRun({ services, tailscale: { hostname: "agent.example.ts.net", createdRoutes: routes } }, {
    table: async () => table, startOf: (pid) => starts[pid] ?? null, signal, graceMs: 100,
    removeRoutes: async (hostname, created) => ({ removed: created, kept: [], blocked: [] }),
  });
  assert.deepEqual(signals, [[200, "SIGTERM"]]);
  assert.deepEqual(result, { stopped: [200], survivors: [], leftovers: { stopped: 0, survivors: [] }, routes: { removed: routes, kept: [], blocked: [] } });
  assert.deepEqual(groupMembers([200, 300], table, (pid) => starts[pid] ?? null), [
    { pgid: 200, members: [{ pid: 201, start: "start 201" }, { pid: 202, start: "start 202" }] },
    { pgid: 300, members: [{ pid: 301, start: "restarted" }] },
  ]);
});

test("a reclaimed run is marked stopped only when nothing it owned remains", async (t) => {
  const file = join(temporary(t, "bootstrap reclaim "), "bootstrap-state.json");
  const route = { port: 51000, target: "http://127.0.0.1:20000" };
  const recorded = {
    version: 1, pid: 4242, processStart: "gone", status: "ready", services: [{ pgid: 600, members: [{ pid: 601, start: "s" }] }],
    tailscale: { hostname: "agent.example.ts.net", createdRoutes: [route] },
  };
  const exited = (group, name) => name !== 0;
  const routes = (result) => async () => ({ removed: [], kept: [], blocked: [], ...result });
  const quiet = { log: () => {}, warn: () => {}, table: async () => "601 1 600\n", startOf: () => "s", graceMs: 50 };
  const attempt = async (options) => {
    writeState(file, recorded);
    return { ok: await reclaim(file, recorded, { ...quiet, ...options }), status: readState(file).status };
  };
  assert.deepEqual(await attempt({ signal: exited, removeRoutes: routes({ removed: [route] }) }), { ok: true, status: "stopped" });
  assert.deepEqual(await attempt({ signal: () => true, removeRoutes: routes({ removed: [route] }) }), { ok: false, status: "ready" });
  assert.deepEqual(await attempt({ signal: exited, removeRoutes: routes({ blocked: [route] }) }), { ok: false, status: "ready" });
  assert.deepEqual(await attempt({ signal: exited, removeRoutes: routes({ kept: [route] }) }), { ok: true, status: "stopped" });
  // Another bootstrap claimed the state file while this one was reclaiming.
  const replacing = async () => {
    writeState(file, { ...recorded, pid: 5151, processStart: "new", status: "starting" });
    return { removed: [route], kept: [], blocked: [] };
  };
  assert.deepEqual(await attempt({ signal: exited, removeRoutes: replacing }), { ok: false, status: "starting" });
});

test("reclaiming a failed run keeps its error and clears a cleanup failure that no longer applies", async (t) => {
  const file = join(temporary(t, "bootstrap reclaim failed "), "bootstrap-state.json");
  const route = { port: 51000, target: "http://127.0.0.1:20000" };
  const recorded = {
    version: 1, pid: 4242, processStart: "gone", status: "failed", error: "Convex backend is unavailable.",
    proxyCleanupError: "Tailscale cleanup failed: timed out", services: [], tailscale: { hostname: "agent.example.ts.net", createdRoutes: [route] },
  };
  const messages = [];
  const quiet = { log: (message) => messages.push(message), warn: () => {}, table: async () => "1 0 1\n" };

  writeState(file, recorded);
  const blocked = async () => ({ removed: [], kept: [], blocked: [route] });
  assert.equal(await reclaim(file, recorded, { ...quiet, removeRoutes: blocked }), false);
  assert.equal(readState(file).status, "failed");
  assert.equal(readState(file).proxyCleanupError, recorded.proxyCleanupError);

  const removed = async () => ({ removed: [route], kept: [], blocked: [] });
  assert.equal(await reclaim(file, recorded, { ...quiet, removeRoutes: removed }), true);
  const reclaimed = readState(file);
  assert.equal(reclaimed.status, "stopped");
  assert.equal(reclaimed.error, recorded.error);
  assert.equal(reclaimed.proxyCleanupError, undefined);
  assert.doesNotMatch(messages[0], /exited without cleaning up/);
});

const scopeUnit = "bootstrap-wt-0123456789ab-mwjhkigu.scope";
const scopeCgroup = `/user.slice/user-1000.slice/user@1000.service/app.slice/${scopeUnit}`;

test("a supervisor owns its cgroup only when it runs in the bootstrap scope its launcher named", () => {
  assert.deepEqual(ownScope(scopeUnit, `0::${scopeCgroup}\n`), { unit: scopeUnit, cgroup: scopeCgroup });
  // A foreground run shares the cgroup of the terminal or agent that started it.
  assert.equal(ownScope(undefined, `0::${scopeCgroup}\n`), undefined);
  assert.equal(ownScope(scopeUnit, "0::/user.slice/user-1000.slice/user@1000.service/app.slice/t3code-claude-81c887b0.scope\n"), undefined);
  assert.equal(ownScope("t3code-claude-81c887b0.scope", "0::/user.slice/user@1000.service/app.slice/t3code-claude-81c887b0.scope\n"), undefined);
  assert.equal(isBootstrapScope({ unit: scopeUnit, cgroup: "/elsewhere/other.scope" }), false);
});

test("sweeping a run stops every leftover process except the supervisor, escalating to SIGKILL", async () => {
  // 245594 ignores SIGTERM, like a process that outlived its service's group.
  const live = new Set([4242, 245594, 245595]);
  const signals = [];
  const signal = (pid, name) => {
    signals.push([pid, name]);
    if (name === "SIGKILL" || pid !== 245594) live.delete(pid);
  };
  const run = { scope: { unit: scopeUnit, cgroup: scopeCgroup }, runId: "run" };
  const result = await sweepRun(run, { self: 4242, processes: () => [...live], signal, graceMs: 100 });
  assert.deepEqual(result, { stopped: 2, survivors: [] });
  assert.deepEqual(signals, [[245594, "SIGTERM"], [245595, "SIGTERM"], [245594, "SIGKILL"]]);
  assert.ok(live.has(4242));
});

test("a run's leftovers never include the processes of a cgroup outside a bootstrap scope", { skip: process.platform !== "linux" }, () => {
  // The test's own cgroup holds this process, but a foreground run must never sweep it.
  const cgroup = readOwnCgroup().split("\n").find((line) => line.startsWith("0::")).slice(3);
  assert.ok(cgroupProcesses(cgroup).includes(process.pid));
  assert.deepEqual(leftoverProcesses({ scope: { unit: basename(cgroup), cgroup } }), []);
});

test("a run's processes are those whose starting environment holds its ID", (t) => {
  const proc = temporary(t, "bootstrap proc ");
  const environ = { 101: ["PATH=/bin", "BOOTSTRAP_RUN_ID=run-a"], 102: ["BOOTSTRAP_RUN_ID=run-a"], 103: ["BOOTSTRAP_RUN_ID=run-ab"],
    104: ["NOTE=BOOTSTRAP_RUN_ID=run-a"], 105: ["BOOTSTRAP_RUN_ID=run-b"], 106: [] };
  for (const [pid, variables] of Object.entries(environ)) {
    mkdirSync(join(proc, pid));
    writeFileSync(join(proc, pid, "environ"), variables.map((variable) => `${variable}\0`).join(""));
  }
  // An exited process leaves no environ to read, and non-numeric entries are not processes.
  mkdirSync(join(proc, "107"));
  mkdirSync(join(proc, "self"));
  assert.deepEqual(runProcesses("run-a", { procRoot: proc }).sort(), [101, 102]);
  assert.deepEqual(runProcesses(undefined, { procRoot: proc }), []);
  assert.deepEqual(runProcesses("run-a", { procRoot: join(proc, "missing") }), []);
});

test("reclaiming a run also sweeps the processes its ID and scope lead to", async () => {
  const swept = [];
  const scope = { unit: scopeUnit, cgroup: scopeCgroup };
  const result = await reclaimStaleRun({ services: [], scope, runId: "run" }, {
    table: async () => "1 0 1\n", graceMs: 10, sweep: async (recorded) => { swept.push(recorded); return { stopped: 1, survivors: [] }; },
  });
  assert.deepEqual(swept, [{ scope, runId: "run" }]);
  assert.deepEqual(result.leftovers, { stopped: 1, survivors: [] });
});

test("a starting run that waits for headroom says why and until when", () => {
  const headroom = { problem: "load 20.0 is above 16 (twice the 8 CPUs)", since: "2026-11-20T10:00:00.000Z", giveUpAt: "2026-11-20T10:15:00.000Z" };
  assert.match(describeHeadroomWait({ status: "starting", headroom }), /since 2026-11-20T10:00:00.000Z: load 20.0 is above 16.*fails at 2026-11-20T10:15:00.000Z/);
  assert.equal(describeHeadroomWait({ status: "ready", headroom }), undefined);
  assert.equal(describeHeadroomWait({ status: "starting" }), undefined);
});

test("each run starts a fresh log and keeps the previous run's", async (t) => {
  const file = join(temporary(t, "bootstrap log "), "bootstrap.log");
  for (const run of ["first", "second", "third"]) {
    const log = openLog(file);
    await new Promise((resolveWrite) => log.end(`${run} run\n`, resolveWrite));
  }
  assert.equal(readFileSync(file, "utf8"), "third run\n");
  assert.equal(readFileSync(`${file}.1`, "utf8"), "second run\n");
  assert.equal(statSync(file).mode & 0o777, 0o600);
});
