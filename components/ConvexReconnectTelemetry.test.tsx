// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { convexLogger } from "@/lib/convex-reconnect";
import { setActiveBrowserSentry } from "@/lib/sentry/active";
import { resetConvex, setConnection } from "@/tests/component/fake-convex";
import { render } from "@/tests/component/render";
import { ConvexReconnectTelemetry } from "./ConvexReconnectTelemetry";

vi.mock("convex/react", () => import("@/tests/component/fake-convex"));

const sentry = {
  captureException: vi.fn(),
  traceId: () => "trace",
  routerTransitionStart: vi.fn(),
  distribution: vi.fn(),
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "log").mockImplementation(() => {});
  // Browser Sentry runs only once analytics consent is granted.
  setActiveBrowserSentry(sentry);
});

afterEach(() => {
  setActiveBrowserSentry(undefined);
  resetConvex();
  vi.restoreAllMocks();
  sentry.distribution.mockReset();
});

test("a reconnect sends its duration and close reason to browser Sentry", () => {
  render(<ConvexReconnectTelemetry />);
  act(() => {
    setConnection({ isWebSocketConnected: false, connectionRetries: 1 });
    vi.advanceTimersByTime(3_000);
  });
  // Convex marks the socket ready, then logs why the previous one closed.
  act(() => {
    setConnection({ isWebSocketConnected: true, connectionRetries: 0 });
    convexLogger.log("WebSocket reconnected at", "t=12.3s", "after disconnect due to", "e2e cut");
  });
  // The report waits for the reconnect to stay live.
  act(() => {
    vi.advanceTimersByTime(5_000);
  });

  expect(sentry.distribution).toHaveBeenCalledWith(
    "convex.reconnect.duration",
    3_000,
    expect.objectContaining({ closeReason: "e2e cut", retries: 1 }),
  );
});
