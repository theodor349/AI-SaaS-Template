"use client";

import { useEffect } from "react";
import { AuthRecovery } from "@/components/auth/auth-boundary";
import { PaidAccessRequired } from "@/components/billing/paid-boundary";
import { hasErrorCode } from "@/convex/lib/errors";
import { reportError } from "@/lib/report-error";

export default function ApplicationError({ error }: { error: Error & { digest?: string } }) {
  // Ended paid access is an expected answer, not a fault.
  const paidAccessRequired = hasErrorCode(error, "PAID_ACCESS_REQUIRED");
  useEffect(() => {
    if (!paidAccessRequired) reportError(error);
  }, [error, paidAccessRequired]);
  if (paidAccessRequired) return <PaidAccessRequired />;
  return <AuthRecovery />;
}
