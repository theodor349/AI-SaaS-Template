import { sourceOf } from "@/convex/acquisition/source";
import { isAuthPath, SIGN_IN_PATH, SIGN_UP_PATH } from "@/lib/auth";

// The address and referrer this page load started with, held in memory only. Loaded by
// instrumentation-client.ts, before a client-side navigation can change the address.
const arrival = typeof document === "undefined" ? null : { href: window.location.href, referrer: document.referrer };

// Metadata for Clerk's sign-up, which copies it to the new user; convex/account/clerk.ts
// reads it there. Nothing is written to cookies or browser storage.
export function signUpMetadata(from = arrival) {
  if (!from) return undefined;
  const { pathname } = new URL(from.href);
  // Clerk's nested steps, such as the return from Google, are not where the visitor
  // arrived. The sign-up that started before them already holds the source.
  if (isAuthPath(pathname) && pathname !== SIGN_IN_PATH && pathname !== SIGN_UP_PATH) return undefined;
  return { signUpSource: sourceOf(from.href, from.referrer) };
}
