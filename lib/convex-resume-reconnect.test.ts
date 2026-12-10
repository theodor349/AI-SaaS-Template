// @vitest-environment happy-dom
import { ConvexReactClient } from "convex/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createResumeReconnector, reconnectOnResume } from "./convex-resume-reconnect";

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
  drop() {
    this.onclose?.({ code: 1011, reason: "dropped" });
  }
}

function setHidden(hidden: boolean) {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
  document.dispatchEvent(new Event("visibilitychange"));
}

test("makes the Convex client skip its backoff when the page becomes visible", async () => {
  FakeSocket.sockets = [];
  const convex = new ConvexReactClient("https://happy-animal-123.convex.cloud", {
    webSocketConstructor: FakeSocket as unknown as typeof WebSocket,
    logger: false,
    unsavedChangesWarning: false,
  });
  const stop = reconnectOnResume(convex);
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
  stop();
  await convex.close();
});
