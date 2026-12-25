import { activeBrowserSentry } from "@/lib/sentry/active";
// Notes how the visitor arrived before the first client-side navigation changes the address.
import "@/lib/sign-up-source";

// Next calls this before every client-side navigation. It runs before hydration on
// every page, so it stays tiny: browser Sentry loads only after analytics consent.
export function onRouterTransitionStart(href: string, navigationType: string) {
  activeBrowserSentry()?.routerTransitionStart(href, navigationType);
}
