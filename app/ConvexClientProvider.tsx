"use client";

import { ReactNode, useEffect, useState } from "react";
import { ConvexReactClient } from "convex/react";
import { ConvexProviderWithClerk } from "convex/react-clerk";
import { useAuth } from "@clerk/nextjs";
import { ConvexReconnectTelemetry } from "@/components/ConvexReconnectTelemetry";
import { UserProvisioning } from "@/components/UserProvisioning";
import { retryWhileOffline } from "@/lib/clerk-token";
import { convexLogger } from "@/lib/convex-reconnect";
import { convexServerDisconnect, reconnectOnResume } from "@/lib/convex-resume-reconnect";
import { maintenanceMode } from "@/lib/maintenance";

const convex = new ConvexReactClient(process.env.NEXT_PUBLIC_CONVEX_URL!, {
  logger: convexLogger,
  onServerDisconnectError: convexServerDisconnect,
});

// Convex reads any getToken error as a sign-out, which replaces the page, so a token
// request that fails while offline waits for the network instead. Convex keeps the
// socket paused until the token arrives. A retry can't apply a stale token: Clerk's
// getToken reads the current session, so it returns null after a sign-out, and Convex
// discards a token fetched for a setAuth that a session or organization change replaced.
// ConvexProviderWithClerk memoizes on this hook's identity, so it stays module-level.
function useAuthRetryingOffline() {
  const auth = useAuth();
  return {
    ...auth,
    getToken: (options?: Parameters<typeof auth.getToken>[0]) => retryWhileOffline(() => auth.getToken(options)),
  };
}

export function ConvexClientProvider({ children }: { children: ReactNode }) {
  const { isLoaded, sessionId, orgId, orgRole } = useAuth();
  useEffect(() => reconnectOnResume(convex), []);
  // Remount readiness and query consumers together so an identity change cannot
  // render the previous scope while the SDK acquires and validates its next token.
  // Clerk's first load after hydration is not a change: Convex auth is still loading
  // then, so the server-rendered page stays mounted instead of replaying its animations.
  // While Clerk reloads, as during an organization switch, the last loaded key holds.
  const scope = JSON.stringify([sessionId, orgId, orgRole]);
  const [scopes, setScopes] = useState<{ first: string; current: string }>();
  if (isLoaded && scopes?.current !== scope) setScopes({ first: scopes?.first ?? scope, current: scope });
  const key = !scopes || scopes.current === scopes.first ? "first" : scopes.current;
  return (
    <ConvexProviderWithClerk key={key} client={convex} useAuth={useAuthRetryingOffline}>
      {/* Provisioning writes to Convex, which refuses writes during maintenance. */}
      {!maintenanceMode && <UserProvisioning />}
      <ConvexReconnectTelemetry />
      {children}
    </ConvexProviderWithClerk>
  );
}
