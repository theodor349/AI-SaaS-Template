"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import { isBillingModel } from "@/convex/billing/plans";
import { AUTHENTICATED_DESTINATION } from "@/lib/auth";
import { useAction } from "@/lib/convex";

// Polar's webhook usually confirms a payment within seconds. When it hasn't,
// billing asks Polar itself at these times after the buyer returns, and at
// DELAYED_AFTER_MS tells them how to reach support.
export const RECOVERY_CHECKS_MS = [10_000, 30_000];
export const DELAYED_AFTER_MS = 60_000;

/** The plan the buyer just paid for at Polar, while the address still says so. */
export function useReturnedPlan() {
  const confirmation = useSearchParams().get("confirmation");
  return isBillingModel(confirmation) ? confirmation : null;
}

// Polar returns buyers to `/billing?confirmation=<plan>`. Billing waits for that
// plan's confirmation, then opens the product. Polar's customer session token
// is removed from the address bar either way.
export function usePaymentReturn(status: FunctionReturnType<typeof api.billing.account.status> | undefined) {
  const params = useSearchParams();
  const router = useRouter();
  const recover = useAction(api.billing.polar.recover);
  const plan = useReturnedPlan();
  const confirmed = plan !== null && status?.state === "active" && status.model === plan;
  const pending = plan !== null && !confirmed;
  const hasSessionToken = params.has("customer_session_token");
  const [delayed, setDelayed] = useState(false);

  useEffect(() => {
    if (confirmed) {
      router.replace(AUTHENTICATED_DESTINATION);
    } else if (hasSessionToken) {
      const next = new URLSearchParams(params.toString());
      next.delete("customer_session_token");
      router.replace(`/billing?${next}`, { scroll: false });
    }
  }, [confirmed, hasSessionToken, params, router]);

  useEffect(() => {
    if (!pending) return;
    // A failed check changes nothing the buyer can act on: the webhook can still
    // arrive, and the delayed message gives them support's address. The backend
    // logs the failure.
    const checks = RECOVERY_CHECKS_MS.map((delay) => setTimeout(() => void recover({}).catch(() => {}), delay));
    const notice = setTimeout(() => setDelayed(true), DELAYED_AFTER_MS);
    return () => {
      checks.forEach(clearTimeout);
      clearTimeout(notice);
    };
  }, [pending, recover]);

  return { plan, pending, confirmed, delayed: pending && delayed };
}
