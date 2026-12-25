import type { Metadata } from "next";
import { maintenanceMode } from "@/lib/maintenance";
import { noIndex } from "@/lib/seo";
import { SignInForm } from "../../_components/auth-forms";
import { MaintenanceNotice } from "../../_components/maintenance-notice";

export const metadata: Metadata = { title: "Sign in", robots: noIndex };

export default function SignInPage() {
  if (maintenanceMode) return <MaintenanceNotice />;
  return (
    <div className="flex justify-center">
      <SignInForm />
    </div>
  );
}
