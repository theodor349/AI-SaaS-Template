// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { resetConvex, setConnection } from "@/tests/component/fake-convex";
import { render } from "@/tests/component/render";
import { ConnectionStatus } from "./connection-status";

vi.mock("convex/react", () => import("@/tests/component/fake-convex"));

let online = true;

beforeEach(() => {
  vi.useFakeTimers();
  online = true;
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => online });
});

afterEach(() => {
  resetConvex();
});

// Going offline makes the browser fire `offline` and Convex lose its socket.
function goOffline() {
  act(() => {
    online = false;
    window.dispatchEvent(new Event("offline"));
    setConnection({ isWebSocketConnected: false });
  });
}

function goOnline() {
  act(() => {
    online = true;
    window.dispatchEvent(new Event("online"));
    setConnection({ isWebSocketConnected: true });
  });
}

function wait(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

const status = () => document.querySelector('[role="status"]')?.textContent ?? "";

test("going offline shows the indicator only after the grace period, and reconnecting announces it", () => {
  render(<ConnectionStatus />);
  goOffline();
  wait(1_999);
  expect(status()).toBe("");
  wait(1);
  expect(status()).toBe("Offline…");

  goOnline();
  expect(status()).toBe("Back online");
});

test("a disconnect shorter than the grace period shows nothing and announces nothing", () => {
  render(<ConnectionStatus />);
  goOffline();
  wait(1_000);
  goOnline();
  expect(status()).toBe("");
  // Nothing appears once the grace period would have ended either.
  wait(3_000);
  expect(status()).toBe("");

  act(() => {
    setConnection({ isWebSocketConnected: false });
  });
  wait(1_000);
  act(() => {
    setConnection({ isWebSocketConnected: true });
  });
  wait(3_000);
  expect(status()).toBe("");
});
