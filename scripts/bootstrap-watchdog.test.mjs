import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { idleDeadline, lastRequestAt } from "./bootstrap/idle.mjs";
import { readState } from "./bootstrap/state.mjs";

const modulePath = (name) => fileURLToPath(new URL(`./bootstrap/${name}`, import.meta.url));

const temporary = (t, name) => {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), name)));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
};

async function exitedWithin(pid, ms) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    try { process.kill(pid, 0); }
    catch (error) { if (error.code === "ESRCH") return true; throw error; }
    await delay(25);
  }
  return false;
}

test("the idle deadline counts from the last request, or from the start when no request came since", () => {
  const startedAt = "2026-12-10T10:00:00.000Z";
  const hour = 60 * 60 * 1000;
  assert.equal(idleDeadline({ startedAt, idleMs: 2 * hour }), "2026-12-10T12:00:00.000Z");
  assert.equal(idleDeadline({ startedAt, lastRequestAt: "2026-12-10T11:30:00.000Z", idleMs: 2 * hour }), "2026-12-10T13:30:00.000Z");
  // The activity file outlives a run, so a request before this run started does not count.
  assert.equal(idleDeadline({ startedAt, lastRequestAt: "2026-12-09T23:00:00.000Z", idleMs: 2 * hour }), "2026-12-10T12:00:00.000Z");
});

test("the request preload records HTTP requests but not WebSocket upgrades", async (t) => {
  const directory = temporary(t, "bootstrap activity ");
  const activity = join(directory, "activity");
  const server = spawn(process.execPath, ["--import", modulePath("request-activity.mjs"), "-e", `
    const server = require("node:http").createServer((req, res) => res.end("ok"));
    // Like Next's HMR socket from an open tab, an upgrade holds a connection without making requests.
    server.on("upgrade", (req, socket) => socket.end("HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\n\\r\\n"));
    server.listen(0, "127.0.0.1", () => console.log(server.address().port));
  `], { env: { ...process.env, BOOTSTRAP_ACTIVITY_FILE: activity }, stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => server.kill("SIGKILL"));
  const [chunk] = await once(server.stdout, "data");
  const port = Number(String(chunk).trim());
  const send = (headers) => new Promise((resolveRequest, reject) => {
    const outgoing = request({ host: "127.0.0.1", port, path: "/_next/webpack-hmr", headers });
    outgoing.once("upgrade", (response, socket) => { socket.destroy(); resolveRequest(response.statusCode); });
    outgoing.once("response", (response) => { response.resume(); response.once("end", () => resolveRequest(response.statusCode)); });
    outgoing.once("error", reject);
    outgoing.end();
  });
  assert.equal(await send({ Connection: "Upgrade", Upgrade: "websocket" }), 101);
  await delay(100);
  assert.equal(existsSync(activity), false, "An upgrade is not a request");
  assert.equal(lastRequestAt(activity), undefined);
  const before = Date.now();
  assert.equal(await send({}), 200);
  await delay(100);
  assert.ok(Date.parse(lastRequestAt(activity)) >= before - 1000, "A request updates the activity file");
});

// A stand-in supervisor: it starts one service in its own process group, records
// it in the state file the way bootstrap does, starts its watchdog, and then
// behaves as the test asks. "idle" handles the watchdog's SIGUSR2 like a working
// supervisor; "stuck" blocks its event loop, so no signal handler ever runs.
async function startSupervisor(t, { mode = "wait", idleMs = null, graceMs = 500 } = {}) {
  const directory = temporary(t, "bootstrap watchdog ");
  const paths = { state: join(directory, "bootstrap-state.json"), log: join(directory, "bootstrap.log"), activity: join(directory, "activity") };
  const supervisor = spawn(process.execPath, ["--input-type=module", "-e", `
    import { spawn, execFileSync } from "node:child_process";
    import { groupMembers, processStart } from ${JSON.stringify(modulePath("processes.mjs"))};
    import { writeState, readState } from ${JSON.stringify(modulePath("state.mjs"))};
    import { startWatchdog } from ${JSON.stringify(modulePath("watchdog.mjs"))};
    const paths = ${JSON.stringify(paths)};
    const service = spawn(process.execPath, ["-e", "setInterval(() => {}, 1e9)"], { detached: true, stdio: "ignore" });
    const startedAt = new Date().toISOString();
    const state = { version: 1, pid: process.pid, processStart: processStart(process.pid), status: "ready", startedAt, root: ${JSON.stringify(directory)},
      services: groupMembers([service.pid], execFileSync("ps", ["-eo", "pid=,ppid=,pgid="], { encoding: "utf8" })) };
    const watchdog = startWatchdog({ stateFile: paths.state, logFile: paths.log, activityFile: paths.activity, pid: process.pid,
      processStart: state.processStart, startedAt, idleMs: ${idleMs}, graceMs: ${graceMs}, checkMs: 50 });
    writeState(paths.state, { ...state, watchdog: { pid: watchdog.pid, processStart: processStart(watchdog.pid) } });
    process.on("SIGUSR2", async () => {
      process.kill(-service.pid, "SIGTERM");
      await watchdog.stop();
      writeState(paths.state, { ...readState(paths.state), status: "stopped", stoppedBy: "SIGUSR2" });
      process.exit(0);
    });
    console.log(JSON.stringify({ service: service.pid }));
    if (${JSON.stringify(mode)} === "stuck") setTimeout(() => { for (;;) {} }, 100);
    else setInterval(() => {}, 1e9);
  `], { stdio: ["ignore", "pipe", "inherit"] });
  const [chunk] = await once(supervisor.stdout, "data");
  const { service } = JSON.parse(String(chunk));
  const { watchdog } = readState(paths.state);
  t.after(() => {
    for (const pid of [supervisor.pid, watchdog.pid, -service]) {
      try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ }
    }
  });
  return { paths, supervisor, service, watchdog };
}

test("the watchdog stops the services of a supervisor killed without its shutdown", { timeout: 15000 }, async (t) => {
  const { paths, supervisor, service, watchdog } = await startSupervisor(t);
  supervisor.kill("SIGKILL");
  assert.ok(await exitedWithin(service, 8000), "The service stopped once its supervisor died");
  assert.ok(await exitedWithin(watchdog.pid, 3000), "The watchdog exited after reclaiming the run");
  const state = readState(paths.state);
  assert.equal(state.status, "stopped");
  assert.equal(state.reclaimedFrom, "stale");
  assert.match(readFileSync(paths.log, "utf8"), /\] Bootstrap supervisor \d+ exited without cleaning up/);
});

test("the watchdog leaves a run alone once its supervisor recorded its own stop", { timeout: 15000 }, async (t) => {
  const { paths, supervisor, service, watchdog } = await startSupervisor(t);
  writeFileSync(paths.state, JSON.stringify({ ...readState(paths.state), status: "stopped" }));
  supervisor.kill("SIGKILL");
  assert.ok(await exitedWithin(watchdog.pid, 3000), "The watchdog exited");
  assert.doesNotThrow(() => process.kill(service, 0), "Nothing was reclaimed");
  assert.equal(readState(paths.state).reclaimedAt, undefined);
});

test("an idle run's watchdog asks its supervisor to stop", { timeout: 15000 }, async (t) => {
  const { paths, supervisor } = await startSupervisor(t, { mode: "idle", idleMs: 300 });
  const [code] = await once(supervisor, "exit");
  assert.equal(code, 0);
  assert.equal(readState(paths.state).stoppedBy, "SIGUSR2");
});

test("requests keep a run from stopping while they continue", { timeout: 15000 }, async (t) => {
  const { paths, supervisor } = await startSupervisor(t, { mode: "idle", idleMs: 600 });
  const keepAlive = setInterval(() => writeFileSync(paths.activity, ""), 100);
  await delay(1500);
  assert.equal(supervisor.exitCode, null, "The run kept going while requests arrived");
  clearInterval(keepAlive);
  const [code] = await once(supervisor, "exit");
  assert.equal(code, 0);
});

test("a stuck supervisor is killed once idle, and its watchdog reclaims the run as an idle stop", { timeout: 15000 }, async (t) => {
  const { paths, supervisor, service, watchdog } = await startSupervisor(t, { mode: "stuck", idleMs: 300, graceMs: 500 });
  const lastRequest = new Date(Date.now() - 60_000);
  writeFileSync(paths.activity, "");
  utimesSync(paths.activity, lastRequest, lastRequest);
  const [, signal] = await once(supervisor, "exit");
  assert.equal(signal, "SIGKILL");
  assert.ok(await exitedWithin(service, 8000), "The service stopped");
  assert.ok(await exitedWithin(watchdog.pid, 3000), "The watchdog exited");
  const state = readState(paths.state);
  assert.equal(state.status, "stopped");
  assert.ok(state.idleStop?.at, JSON.stringify(state));
  assert.match(readFileSync(paths.log, "utf8"), /did not stop within 0\.5s[\s\S]*exited without cleaning up/);
});
