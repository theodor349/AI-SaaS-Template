import type { ReactNode } from "react";
import { AccountBoundary } from "@/components/auth/account-boundary";
import { AuthBoundary } from "@/components/auth/auth-boundary";
import { PaidBoundary } from "@/components/billing/paid-boundary";
import { billingEnabled } from "@/convex/billing/plans";
import { InstallOffer } from "./_components/install-offer";

// A free app waits only for a ready account and makes no paid check.
const AccessBoundary = billingEnabled ? PaidBoundary : AccountBoundary;

// The access boundary shows the loading screen for both sign-in and the account, so the
// AuthBoundary renders it while auth loads instead of its own pending state. InstallOffer
// calls no paid function, so it renders beside the page; a component that does goes in
// the boundary's `whenConfirmed`, because this segment's error.tsx can't catch its errors.
export default function ApplicationLayout({ children }: { children: ReactNode }) {
  return (
    <AuthBoundary renderWhilePending>
      <AccessBoundary>
        {children}
        <InstallOffer />
      </AccessBoundary>
    </AuthBoundary>
  );
}
