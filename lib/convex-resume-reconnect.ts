import type { ConvexReactClient } from "convex/react";

// After the page becomes visible, the client may still be waiting out a reconnect
// backoff that grew while the device slept, up to 24 seconds. For this long after
// the page becomes visible, the reconnector retries on its own schedule instead.
const RESUME_RETRY_WINDOW_MS = 30_000;
// How often it retries in that window. A waking device's network returns at a time
// nobody can predict, so a short fixed interval bounds the wait after it does.
const RESUME_RETRY_INTERVAL_MS = 100;

// Reconnects the Convex client as soon as it can after the page becomes visible.
// Feed it the client's connection state, page visibility, and the browser's online
// flag. While the page is visible, within the window after it became visible, the
// browser is online, and the socket is down, it calls `reconnect` at once and then
// every RESUME_RETRY_INTERVAL_MS until the socket is up. Hidden pages and offline
// browsers are left to the client's own backoff and `online` handler.
export function createResumeReconnector(reconnect: () => void) {
  let visible = true;
  let connected = true;
  let online = true;
  let windowEndsAt = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;

  const shouldRetry = () => visible && online && !connected && Date.now() < windowEndsAt;

  function retry() {
    retryTimer = undefined;
    if (!shouldRetry()) return;
    // Scheduled first: `reconnect` dispatches an `online` event, which calls back into `online`.
    retryTimer = setTimeout(retry, RESUME_RETRY_INTERVAL_MS);
    reconnect();
  }

  function update() {
    if (!shouldRetry()) {
      clearTimeout(retryTimer);
      retryTimer = undefined;
    } else if (retryTimer === undefined) {
      retry();
    }
  }

  return {
    connection(isConnected: boolean) {
      connected = isConnected;
      update();
    },
    visibility(isVisible: boolean) {
      if (isVisible && !visible) windowEndsAt = Date.now() + RESUME_RETRY_WINDOW_MS;
      visible = isVisible;
      update();
    },
    online(isOnline: boolean) {
      online = isOnline;
      update();
    },
    dispose() {
      clearTimeout(retryTimer);
    },
  };
}

// Makes the Convex client reconnect at once when the user returns to the page, instead
// of waiting out a backoff that grew while the device slept. Returns a cleanup.
export function reconnectOnResume(convex: ConvexReactClient) {
  // Convex skips its backoff on the browser's `online` event. The reconnector only
  // retries while navigator.onLine is true, so the event never contradicts the browser.
  const reconnector = createResumeReconnector(() => window.dispatchEvent(new Event("online")));
  const onVisibility = () => reconnector.visibility(document.visibilityState === "visible");
  const onOnline = () => reconnector.online(navigator.onLine);
  reconnector.connection(convex.connectionState().isWebSocketConnected);
  onVisibility();
  onOnline();
  const unsubscribe = convex.subscribeToConnectionState((state) => reconnector.connection(state.isWebSocketConnected));
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("online", onOnline);
  window.addEventListener("offline", onOnline);
  return () => {
    unsubscribe();
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("online", onOnline);
    window.removeEventListener("offline", onOnline);
    reconnector.dispose();
  };
}
