"use client";

import { createContext, useContext, type ReactNode } from "react";
import { showErrorToast } from "@/lib/error-toast";
import { rateLimitMessage } from "@/lib/rate-limit";
import { useCheckout } from "../../_components/use-checkout";
import { BILLING_REQUEST_ERROR, useBillingActions } from "./use-billing-actions";

const BillingActionsContext = createContext<{
  actions: ReturnType<typeof useBillingActions>;
  checkout: ReturnType<typeof useCheckout>;
} | null>(null);

function checkoutFailed(error: unknown) {
  const description = rateLimitMessage(error) ?? "Please try again in a moment.";
  showErrorToast(BILLING_REQUEST_ERROR, "We couldn’t open checkout", { description });
}

// Status controls and plan cards share pending state to prevent competing requests.
export function BillingActionsProvider({ children }: { children: ReactNode }) {
  const actions = useBillingActions();
  const checkout = useCheckout({ onError: checkoutFailed });
  return <BillingActionsContext.Provider value={{ actions, checkout }}>{children}</BillingActionsContext.Provider>;
}

export function useBillingRequests() {
  const requests = useContext(BillingActionsContext);
  if (!requests) throw new Error("Billing requests require BillingActionsProvider");
  return requests;
}
