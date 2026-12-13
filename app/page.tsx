import { Link } from "@/components/navigation/link";
import { ArrowDown, ArrowRight, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { appConfig } from "@/app.config";
import { billingEnabled } from "@/convex/billing/plans";
import { SIGN_UP_PATH } from "@/lib/auth";
import { publicPageMetadata } from "@/lib/seo";
import { LandingFeatures } from "./_components/landing-features";
import { LandingPricing } from "./_components/landing-pricing";
import { GettingStarted } from "./_components/getting-started";
import { OrganizationSchema } from "./_components/organization-schema";

export const metadata = publicPageMetadata({
  title: { absolute: `${appConfig.appName} — ${appConfig.tagline}` },
  description: appConfig.description,
  path: "/",
});

export default function Home() {
  return (
    <div className="flex flex-col gap-20 sm:gap-28">
      <OrganizationSchema />
      <section aria-labelledby="hero-heading" className="grid items-center gap-12 py-8 sm:py-16 lg:grid-cols-2 lg:gap-20">
        <div className="flex flex-col items-start gap-7">
          <p className="flex items-center gap-2 text-xs font-medium tracking-widest uppercase text-muted-foreground">
            <Sparkles aria-hidden="true" size={16} /> {appConfig.appName}
          </p>
          <h1 id="hero-heading" className="max-w-xl text-5xl font-semibold tracking-tight text-balance sm:text-6xl lg:text-7xl">
            {appConfig.tagline}.
          </h1>
          <p className="max-w-lg text-lg leading-relaxed text-muted-foreground">
            A starting point for your next AI product. Built with Next.js and Convex,
            with account management{billingEnabled && " and payments"} already connected, so you can focus
            on what makes your application useful.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button asChild size="lg">
              {billingEnabled
                ? <Link href="#pricing">Explore plans <ArrowRight aria-hidden="true" /></Link>
                : <Link href={SIGN_UP_PATH}>Get started <ArrowRight aria-hidden="true" /></Link>}
            </Button>
            <Button asChild size="lg" variant="ghost">
              <Link href="#features">See what’s included <ArrowDown aria-hidden="true" /></Link>
            </Button>
          </div>
          {billingEnabled && <p className="text-sm text-muted-foreground">One product. Three ways to get Pro access.</p>}
        </div>
        <GettingStarted />
      </section>
      <LandingFeatures />
      {billingEnabled && <LandingPricing />}
      <footer className="flex flex-col justify-between gap-4 border-t pt-6 text-xs text-muted-foreground sm:flex-row">
        <p>{appConfig.appName} · Built for your next project.</p>
        <nav aria-label="Legal" className="flex flex-wrap gap-5">
          <Link href="/privacy" className="inline-flex items-center justify-center hover:text-foreground focus-visible:underline pointer-coarse:min-h-12 pointer-coarse:min-w-12">Privacy</Link>
          <Link href="/terms" className="inline-flex items-center justify-center hover:text-foreground focus-visible:underline pointer-coarse:min-h-12 pointer-coarse:min-w-12">Terms</Link>
          <Link href="/cookies" className="inline-flex items-center justify-center hover:text-foreground focus-visible:underline pointer-coarse:min-h-12 pointer-coarse:min-w-12">Cookies</Link>
        </nav>
      </footer>
    </div>
  );
}
