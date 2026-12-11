// @vitest-environment happy-dom
import { ConvexReactClient } from "convex/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { convexServerDisconnect, createResumeReconnector, reconnectOnResume } from "./convex-resume-reconnect";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function reconnectorWithCalls() {
  const reconnect = vi.fn();
  const reconnector = createResumeReconnector(reconnect);
  return { reconnect, reconnector };
}

test("leaves a drop to the client's backoff while the page stays visible", () => {
  const { reconnect, reconnector } = reconnectorWithCalls();
  reconnector.connection(false);
  vi.advanceTimersByTime(5_000);
  expect(reconnect).not.toHaveBeenCalled();
});

test("retries at once and then every 100ms after the page becomes visible, until connected", () => {
  const { reconnect, reconnector } = reconnectorWithCalls();
  reconnector.visibility(false);
  reconnector.connection(false);
  vi.advanceTimersByTime(60_000);
  expect(reconnect).not.toHaveBeenCalled();

  reconnector.visibility(true);
  expect(reconnect).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1_000);
  expect(reconnect).toHaveBeenCalledTimes(11);

  reconnector.connection(true);
  vi.advanceTimersByTime(1_000);
  expect(reconnect).toHaveBeenCalledTimes(11);
});

test("reconnects at once when the socket drops soon after the page becomes visible", () => {
  const { reconnect, reconnector } = reconnectorWithCalls();
  reconnector.visibility(false);
  reconnector.visibility(true);
  vi.advanceTimersByTime(10_000);
  reconnector.connection(false);
  expect(reconnect).toHaveBeenCalledTimes(1);
});

test("stops retrying while the page is hidden or the browser is offline, and after 30 seconds", () => {
  const { reconnect, reconnector } = reconnectorWithCalls();
  reconnector.connection(false);
  reconnector.visibility(false);
  reconnector.visibility(true);
  reconnector.online(false);
  vi.advanceTimersByTime(1_000);
  expect(reconnect).toHaveBeenCalledTimes(1);

  reconnector.online(true);
  expect(reconnect).toHaveBeenCalledTimes(2);
  reconnector.visibility(false);
  vi.advanceTimersByTime(1_000);
  expect(reconnect).toHaveBeenCalledTimes(2);

  reconnector.visibility(true);
  vi.advanceTimersByTime(30_000);
  const calls = reconnect.mock.calls.length;
  vi.advanceTimersByTime(5_000);
  expect(reconnect).toHaveBeenCalledTimes(calls);
});

test("leaves the rest of the window to the client's backoff once the server reports trouble", () => {
  const { reconnect, reconnector } = reconnectorWithCalls();
  reconnector.connection(false);
  reconnector.visibility(false);
  reconnector.visibility(true);
  // A refusal without a server error, as from a network that isn't back yet, keeps the retries going.
  reconnector.serverDisconnect("WebSocket closed with code 1011: unreachable");
  vi.advanceTimersByTime(100);
  expect(reconnect).toHaveBeenCalledTimes(2);

  reconnector.serverDisconnect("WebSocket closed with code 1011: TooManyConcurrentRequests: retry later");
  vi.advanceTimersByTime(5_000);
  expect(reconnect).toHaveBeenCalledTimes(2);

  // The next return to the page starts a new window.
  reconnector.visibility(false);
  reconnector.visibility(true);
  expect(reconnect).toHaveBeenCalledTimes(3);
});

test("reconnects at once after a connected socket drops, but leaves a second drop in the window to the client", () => {
  const { reconnect, reconnector } = reconnectorWithCalls();
  reconnector.visibility(false);
  reconnector.visibility(true);
  reconnector.connection(false);
  expect(reconnect).toHaveBeenCalledTimes(1);
  reconnector.connection(true);

  reconnector.connection(false);
  vi.advanceTimersByTime(5_000);
  expect(reconnect).toHaveBeenCalledTimes(1);
});

// The Convex client's sockets, opened, refused or dropped by the test.
class FakeSocket {
  static sockets: FakeSocket[] = [];
  onopen?: () => void;
  onclose?: (event: { code: number; reason: string }) => void;
  onmessage?: () => void;
  onerror?: () => void;
  constructor() {
    FakeSocket.sockets.push(this);
  }
  send() {}
  close() {
    this.onclose?.({ code: 1000, reason: "" });
  }
  open() {
    this.onopen?.();
  }
  drop(reason = "dropped") {
    this.onclose?.({ code: 1011, reason });
  }
}

function setHidden(hidden: boolean) {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
  document.dispatchEvent(new Event("visibilitychange"));
}

function createClient() {
  FakeSocket.sockets = [];
  const convex = new ConvexReactClient("https://happy-animal-123.convex.cloud", {
    webSocketConstructor: FakeSocket as unknown as typeof WebSocket,
    logger: false,
    unsavedChangesWarning: false,
    onServerDisconnectError: convexServerDisconnect,
  });
  const stop = reconnectOnResume(convex);
  return async () => {
    stop();
    await convex.close();
  };
}

test("makes the Convex client skip its backoff when the page becomes visible", async () => {
  const close = createClient();
  FakeSocket.sockets[0].open();
  setHidden(true);
  FakeSocket.sockets[0].drop();
  await vi.advanceTimersByTimeAsync(400);
  // Convex waits at least 500ms before its first retry.
  expect(FakeSocket.sockets).toHaveLength(1);

  setHidden(false);
  await vi.advanceTimersByTimeAsync(0);
  expect(FakeSocket.sockets).toHaveLength(2);
  // The backend still refuses, so the reconnector keeps trying.
  FakeSocket.sockets[1].drop();
  await vi.advanceTimersByTimeAsync(100);
  expect(FakeSocket.sockets).toHaveLength(3);

  FakeSocket.sockets[2].open();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(FakeSocket.sockets).toHaveLength(3);
  await close();
});

test("keeps the Convex client's backoff when the server closes the socket because it is overloaded", async () => {
  const close = createClient();
  FakeSocket.sockets[0].open();
  setHidden(true);
  setHidden(false);
  FakeSocket.sockets[0].drop("TooManyConcurrentRequests");
  // Convex waits at least 1.5 seconds after this reason.
  await vi.advanceTimersByTimeAsync(1_000);
  expect(FakeSocket.sockets).toHaveLength(1);
  await close();
});
