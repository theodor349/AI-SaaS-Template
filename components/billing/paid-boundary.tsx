"use client";

import { useAuth } from "@clerk/nextjs";
import { useRouter } from "next/navigation";
import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { api } from "@/convex/_generated/api";
import { AccountPending, useAccountStatus } from "@/components/auth/account-boundary";
import { billingEnabled } from "@/convex/billing/plans";
import { useAction } from "@/lib/convex";
import { forgetPaidAccess, PAID_ACCESS_STORAGE_KEY, rememberedPaidAccess, rememberPaidAccess } from "@/lib/billing/paid-access-memory";

function subscribe(onChange: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === PAID_ACCESS_STORAGE_KEY || event.key === null) onChange();
  };
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}

// False while server rendering and hydrating, and until Clerk knows the user.
function useRememberedPaidAccess(userId: string | null | undefined) {
  return useSyncExternalStore(subscribe, () => !!userId && rememberedPaidAccess(userId), () => false);
}

// AccountBoundary with a paid check on top: it sends users without Pro to /billing and
// asks Polar again when the paid time runs out. Render it below an AuthBoundary with
// `renderWhilePending`, so this one component shows both loading steps and its spinner
// keeps turning between them.
//
// A user this browser remembers with paid access sees the app as soon as Clerk has loaded,
// and the account status then confirms or corrects it. Their components' queries can't run
// without the user's token: Convex's provider calls setAuth, which holds requests until the
// token is sent, in an effect that runs before the effects of its children. If the server
// refuses one with PAID_ACCESS_REQUIRED first, the app's error.tsx shows PaidAccessRequired.
//
// That error.tsx sits below the layout, so it catches errors from the page but not from
// components the layout renders beside it. Pass anything an app renders for every paid
// page that calls a paid function, such as a component that saves a browser setting, as
// `whenConfirmed`. It mounts once the status confirms paid access, so the server never
// refuses it there and the root error page never shows for an ended plan.
export function PaidBoundary({ children, whenConfirmed }: { children: ReactNode; whenConfirmed?: ReactNode }) {
  const { userId } = useAuth();
  const remembered = useRememberedPaidAccess(userId);
  const { status, ready, step } = useAccountStatus();
  const recover = useAction(api.billing.polar.recover);
  const router = useRouter();
  // Mirrors requirePro, which lets every active user in when billing is off.
  const active = !billingEnabled || status?.state === "active";
  const paidThrough = billingEnabled ? status?.paidThrough ?? null : null;
  useEffect(() => {
    if (ready && !active) router.replace("/billing");
  }, [ready, active, router]);
  useEffect(() => {
    if (!userId || !ready) return;
    if (active) rememberPaidAccess(userId, paidThrough);
    else forgetPaidAccess(userId);
  }, [userId, ready, active, paidThrough]);
  useEffect(() => {
    if (!paidThrough) return;
    const timer = setTimeout(() => { void recover({}).catch(() => router.replace("/billing")); }, Math.min(2_147_483_647, Math.max(0, paidThrough - Date.now())));
    return () => clearTimeout(timer);
  }, [paidThrough, recover, router]);
  const confirmed = ready && active;
  const open = status === undefined ? remembered : confirmed;
  if (!open) return <AccountPending step={step} />;
  return (
    <>
      {children}
      {confirmed && whenConfirmed}
    </>
  );
}

// What an error boundary below PaidBoundary shows for a PAID_ACCESS_REQUIRED error: the
// server refused a paid function before the account status arrived, as after a refund
// this browser didn't know about. It forgets the remembered access and opens /billing.
export function PaidAccessRequired() {
  const { userId } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (userId) forgetPaidAccess(userId);
    router.replace("/billing");
  }, [userId, router]);
  return <AccountPending step={1} />;
}
