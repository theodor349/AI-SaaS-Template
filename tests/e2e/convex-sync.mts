import type { Page } from "@playwright/test";
import { ConvexError, jsonToConvex, type JSONValue } from "convex/values";
import { resolveLocalTestConfig } from "../../scripts/local-test-config.mjs";

// Intercepts the browser's Convex sync WebSocket so a test can answer actions,
// hold authentication or backend responses, reject a token, cut the connection,
// and observe query subscriptions and results while every other message still
// reaches this worktree's backend. Specs get it as the `sync` fixture.
//
// This is the only E2E code that depends on Convex's private wire protocol
// (convex/src/browser/sync/protocol.ts). If a Convex upgrade breaks these tests,
// compare the frame types below with that file and fix them here.

type ClientFrame =
  | { type: "Action"; requestId: number; udfPath: string; args: [JSONValue] }
  | { type: "Authenticate"; tokenType: "User" | "Admin" | "None"; baseVersion: number }
  | { type: "ModifyQuerySet"; modifications: Array<{ type: "Add"; queryId: number; udfPath: string } | { type: "Remove"; queryId: number }> }
  | { type: "Other" };
type ServerFrame =
  | { type: "Transition"; modifications: Array<{ type: string; queryId: number; value?: JSONValue }> }
  | { type: "ActionResponse"; requestId: number; success: true; result: JSONValue }
  | { type: "ActionResponse"; requestId: number; success: false; result: string; errorData?: JSONValue }
  | { type: "Other" };

/** The backend's answer to a forwarded action, with a failure rebuilt as the browser client would throw it. */
export type ActionOutcome = { success: true; result: JSONValue } | { success: false; error: Error };

export type ActionCall<Args> = {
  args: Args;
  /** Resolves the browser's call with `result` without running the backend action. */
  succeed: (result: JSONValue, logLines?: string[]) => void;
  /** Rejects the browser's call with `message` without running the backend action. */
  fail: (message: string) => void;
  /** Sends the original request on to the backend. */
  forward: () => void;
  /** Resolves with the backend's answer after `forward` sent the request. */
  forwardedAnswer: Promise<ActionOutcome>;
};

export async function interceptConvexSync(page: Page) {
  const backendHost = new URL(resolveLocalTestConfig().config.env.NEXT_PUBLIC_CONVEX_URL).host;
  const actions = new Map<string, (call: ActionCall<never>) => void | Promise<void>>();
  const subscribed = new Set<string>();
  const delivered: Array<{ path: string; at: number }> = [];
  const open = new Set<{ close: (options?: { code?: number; reason?: string }) => Promise<void> }>();
  let reachable = true;
  let refused = 0;
  let expiringToken = false;
  const replacements = new Map<string, JSONValue>();
  const heldAuthentication: Array<() => void> = [];
  const heldResponses: Array<() => void> = [];
  let holdingAuthentication = false;
  let holdingResponses = false;
  let holdResponsesFrom: string | undefined;
  let authentications = 0;
  let rejectToken = () => {};

  await page.routeWebSocket((url) => url.host === backendHost && url.pathname.endsWith("/sync"), (socket) => {
    if (!reachable) {
      refused++;
      void socket.close({ code: 1011, reason: "unreachable" });
      return;
    }
    const server = socket.connectToServer();
    open.add(socket);
    // With a close handler, Playwright no longer forwards the closure to the backend.
    socket.onClose(() => {
      open.delete(socket);
      void server.close();
    });
    // Query and request IDs are per connection; a reconnect starts a new query set.
    const queryPaths = new Map<number, string>();
    const forwarded = new Map<number, (outcome: ActionOutcome) => void>();
    // After answering an expired token, nothing else from this connection reaches the
    // backend, since the client drops it to fetch a fresh token.
    let rejectedToken = false;

    socket.onMessage((message) => {
      const frame = JSON.parse(message.toString()) as ClientFrame;
      if (rejectedToken) return;
      if (frame.type === "Authenticate" && frame.tokenType === "User" && expiringToken) {
        expiringToken = false;
        rejectedToken = true;
        socket.send(JSON.stringify({ type: "AuthError", error: "Token expired", baseVersion: frame.baseVersion, authUpdateAttempted: true }));
        return;
      }
      const forward = () => server.send(message);
      if (frame.type === "ModifyQuerySet") {
        for (const modification of frame.modifications) {
          if (modification.type === "Add") {
            queryPaths.set(modification.queryId, modification.udfPath);
            subscribed.add(modification.udfPath);
          } else {
            queryPaths.delete(modification.queryId);
          }
        }
      }
      if (frame.type === "Authenticate" && frame.tokenType === "User") {
        authentications++;
        // The backend's answer when a token expired while the app was suspended or offline.
        rejectToken = () => socket.send(JSON.stringify({ type: "AuthError", error: "Token expired", baseVersion: frame.baseVersion, authUpdateAttempted: true }));
      }
      if (frame.type === "Authenticate" && frame.tokenType !== "None" && holdingAuthentication) {
        heldAuthentication.push(forward);
        return;
      }
      const handler = frame.type === "Action" ? actions.get(frame.udfPath) : undefined;
      if (frame.type !== "Action" || !handler) {
        forward();
        return;
      }
      // Only the first answer counts, so tests can release a call more than once.
      let answered = false;
      const answer = (send: () => void) => {
        if (answered) return;
        answered = true;
        send();
      };
      const respond = (response: { success: true; result: JSONValue; logLines: string[] } | { success: false; result: string; logLines: string[] }) =>
        answer(() => socket.send(JSON.stringify({ type: "ActionResponse", requestId: frame.requestId, ...response })));
      let resolveForwarded: (outcome: ActionOutcome) => void = () => {};
      const forwardedAnswer = new Promise<ActionOutcome>((resolve) => { resolveForwarded = resolve; });
      void handler({
        args: frame.args[0] as never,
        succeed: (result, logLines = []) => respond({ success: true, result, logLines }),
        fail: (result) => respond({ success: false, result, logLines: [] }),
        forward: () => answer(() => {
          forwarded.set(frame.requestId, resolveForwarded);
          forward();
        }),
        forwardedAnswer,
      });
    });

    server.onMessage((message) => {
      let text = message.toString();
      const frame = JSON.parse(text) as ServerFrame;
      const updated = frame.type === "Transition"
        ? frame.modifications.filter((modification) => modification.type === "QueryUpdated")
        : [];
      for (const modification of updated) {
        const path = queryPaths.get(modification.queryId);
        if (path) delivered.push({ path, at: Date.now() });
      }
      if (forwarded.size) {
        const resolve = frame.type === "ActionResponse" ? forwarded.get(frame.requestId) : undefined;
        if (frame.type === "ActionResponse" && resolve) {
          forwarded.delete(frame.requestId);
          resolve(frame.success
            ? { success: true, result: frame.result }
            : { success: false, error: frame.errorData === undefined ? new Error(frame.result) : new ConvexError(jsonToConvex(frame.errorData)) });
        }
      }
      if (replacements.size || holdResponsesFrom) {
        for (const modification of updated) {
          const path = queryPaths.get(modification.queryId);
          if (path && replacements.has(path)) modification.value = replacements.get(path)!;
        }
        if (holdResponsesFrom && updated.some((modification) => queryPaths.get(modification.queryId) === holdResponsesFrom)) {
          holdingResponses = true;
        }
        if (replacements.size) text = JSON.stringify(frame);
      }
      if (holdingResponses) heldResponses.push(() => socket.send(text));
      else socket.send(text);
    });
  });

  return {
    /** Handles every browser call to the action at `udfPath`, such as "billing/polar:checkout". */
    onAction: <Args = Record<string, JSONValue>,>(udfPath: string, handler: (call: ActionCall<Args>) => void | Promise<void>) => {
      actions.set(udfPath, handler);
    },
    /** Whether the browser has subscribed to the query at `udfPath`. */
    hasSubscribed: (udfPath: string) => subscribed.has(udfPath),
    /** Forgets the subscriptions seen so far, so hasSubscribed answers for what a later page load asks for. */
    forgetSubscriptions: () => subscribed.clear(),
    /** The paths of every query the browser has subscribed to. */
    subscriptions: () => [...subscribed],
    /** The query paths of the results the backend has sent, in order, across reconnects. */
    deliveredResults: () => delivered.map((result) => result.path),
    /** When the first query result after `time`, in epoch milliseconds, reached the browser. */
    firstResultAfter: (time: number) => delivered.find((result) => result.at > time)?.at,
    /**
     * Closes the browser's connections to the backend, as a dropped network
     * does. The client reconnects on its own unless the backend is unreachable.
     */
    disconnect: (options?: { code?: number; reason?: string }) => Promise.all([...open].map((socket) => socket.close(options))),
    /** While false, the backend refuses every new connection. */
    setReachable: (value: boolean) => {
      reachable = value;
    },
    /** How many connections the backend has refused while unreachable. */
    refusedConnections: () => refused,
    /** Answers the next token the browser sends as expired, as the backend does after a long sleep. */
    expireNextToken: () => {
      expiringToken = true;
    },
    /** Replaces every result the backend sends for the query at `udfPath`. */
    replaceQueryResult: (udfPath: string, value: JSONValue) => {
      replacements.set(udfPath, value);
    },
    /** Holds token authentication, so the client stays unauthenticated until released. */
    holdAuthentication: () => {
      holdingAuthentication = true;
    },
    /** Rejects the last accepted token, so the client fetches a fresh one and reconnects. */
    rejectToken: () => rejectToken(),
    /** How many tokens the browser has sent, across reconnects. */
    authentications: () => authentications,
    releaseAuthentication: () => {
      holdingAuthentication = false;
      heldAuthentication.splice(0).forEach((send) => send());
    },
    /**
     * Holds backend messages until released. With `udfPath`, holding starts at the
     * first result for that query; later messages wait too, preserving their order.
     */
    holdResponses: (udfPath?: string) => {
      if (udfPath) holdResponsesFrom = udfPath;
      else holdingResponses = true;
    },
    pendingResponses: () => heldResponses.length,
    releaseResponses: () => {
      holdingResponses = false;
      holdResponsesFrom = undefined;
      heldResponses.splice(0).forEach((send) => send());
    },
  };
}
