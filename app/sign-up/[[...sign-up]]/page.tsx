import type { Metadata } from "next";
import { billingEnabled, isBillingModel } from "@/convex/billing/plans";
import { maintenanceMode } from "@/lib/maintenance";
import { noIndex } from "@/lib/seo";
import { Link } from "@/components/typography/link";
import { SignUpForm } from "../../_components/auth-forms";
import { MaintenanceNotice } from "../../_components/maintenance-notice";
import { SelectedPlan } from "./_components/selected-plan";

export const metadata: Metadata = { title: "Sign up", robots: noIndex };

// Pricing sends visitors here with `redirect_url=/checkout?plan=<plan>`.
function chosenPlan(redirectUrl: string | string[] | undefined) {
  if (!billingEnabled || typeof redirectUrl !== "string") return null;
  try {
    const url = new URL(redirectUrl, "https://app.invalid");
    const plan = url.searchParams.get("plan");
    return url.pathname === "/checkout" && isBillingModel(plan) ? plan : null;
  } catch {
    return null;
  }
}

export default async function SignUpPage({ searchParams }: {
  searchParams: Promise<{ redirect_url?: string | string[] }>;
}) {
  if (maintenanceMode) return <MaintenanceNotice />;
  const plan = chosenPlan((await searchParams).redirect_url);
  return (
    <div className="flex flex-col items-center gap-4">
      {plan && <div className="w-full max-w-100"><SelectedPlan plan={plan} /></div>}
      <SignUpForm />
      {/* Names the terms here rather than relying on Clerk's legal consent setting, which is off by default. */}
      <p className="max-w-100 text-center text-sm text-balance text-muted-foreground">
        By creating an account you accept the <Link href="/terms">Terms of Service</Link> and
        the <Link href="/privacy">Privacy Policy</Link>.
      </p>
    </div>
  );
}
