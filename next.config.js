// Bootstrap's local stack reports browser and server Sentry events to the app's own fake
// ingest route (app/e2e/sentry) instead of any configured project, so E2E tests
// can observe them and worktrees never report to a real Sentry project.
function sentryDsn() {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL;
  if (process.env.E2E_TEST_ROUTES !== "1" || !appUrl) return process.env.NEXT_PUBLIC_SENTRY_DSN ?? "";
  const { protocol, host } = new URL(appUrl);
  return `${protocol}//e2e@${host}/e2e/sentry/1`;
}

// MAINTENANCE_MODE=1 pauses the app for this build; see docs/deployment.md#pausing-the-app.
// Any other value fails the build rather than silently leaving the app running.
function maintenanceMode() {
  const value = process.env.MAINTENANCE_MODE ?? "";
  if (value !== "" && value !== "1") throw new Error(`MAINTENANCE_MODE must be 1 or unset, not "${value}".`);
  return value;
}

// Next's agent upgrade check looks up npm advisories once next dev is ready. When a
// coding agent started the server and the installed Next has an advisory, it stops
// next dev, and bootstrap then stops the whole stack. Bootstrap stacks turn it off.
// They carry bootstrap's wt- WORKTREE_ID; hosted deployments set another value, such
// as cloud-dev, and keep Next's default, as does a plain pnpm dev.
const bootstrapStack = /^wt-[0-9a-f]{12}$/.test(process.env.WORKTREE_ID ?? "");

// Sent with every response, static files included. The Content Security Policy,
// including frame-ancestors 'none', is set per page in proxy.ts.
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // A fallback for browsers that ignore CSP frame-ancestors.
  { key: "X-Frame-Options", value: "DENY" },
  // Turns off features the app doesn't use. Passkeys and the clipboard keep their defaults.
  {
    key: "Permissions-Policy",
    value: "accelerometer=(), browsing-topics=(), camera=(), display-capture=(), geolocation=(), gyroscope=(), hid=(), magnetometer=(), microphone=(), midi=(), payment=(), serial=(), usb=()",
  },
  // Deployments only: next dev is plain HTTP, and a bootstrap stack's production
  // build (pnpm bootstrap --production-build) serves loopback or a Tailscale host that
  // other services share, which a two-year pin would force onto HTTPS. Without
  // includeSubDomains, so an app on an apex domain doesn't force HTTPS on its siblings.
  ...(process.env.NODE_ENV === "production" && !bootstrapStack ? [{ key: "Strict-Transport-Security", value: "max-age=63072000" }] : []),
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  agentRules: false,
  allowedDevOrigins: process.env.NEXT_PUBLIC_APP_URL
    ? [new URL(process.env.NEXT_PUBLIC_APP_URL).hostname]
    : [],
  // Preserve 127.0.0.1 in Clerk's internal rewrite when Next binds to loopback.
  skipProxyUrlNormalize: true,
  ...(bootstrapStack ? { experimental: { agentUpgrade: false } } : {}),
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  // next/og tries an optional import of sharp, so the tracer copies sharp and two
  // libvips builds, about 40 MB, into every page function. The image routes are
  // prerendered at build time, and next/og falls back to its bundled WASM renderer
  // without sharp. Vercel counts every kept deployment's functions toward storage.
  outputFileTracingExcludes: {
    "*": ["node_modules/**/sharp", "node_modules/**/sharp/**", "node_modules/**/@img/**"],
  },
  // Inlined into browser code; read through lib/sentry/options.ts.
  env: {
    NEXT_PUBLIC_SENTRY_DSN: sentryDsn(),
    NEXT_PUBLIC_SENTRY_ENVIRONMENT: process.env.WORKTREE_ID ?? "",
    NEXT_PUBLIC_SENTRY_RELEASE: process.env.VERCEL_GIT_COMMIT_SHA ?? "",
    // Read by components/pwa/service-worker.tsx so each deploy updates the worker.
    NEXT_PUBLIC_DEPLOYMENT_VERSION: process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_GIT_COMMIT_SHA || "",
    // Read through lib/maintenance.ts.
    NEXT_PUBLIC_MAINTENANCE_MODE: maintenanceMode(),
  },
}

// Sentry's build plugin uploads source maps for the release, and runs only when
// SENTRY_AUTH_TOKEN is set, as on Vercel. Other builds keep this config unchanged;
// a failed upload warns instead of failing the build.
module.exports = process.env.SENTRY_AUTH_TOKEN
  ? require("@sentry/nextjs/config").withSentryConfig(nextConfig, {
    org: process.env.SENTRY_ORG,
    project: process.env.SENTRY_PROJECT,
    authToken: process.env.SENTRY_AUTH_TOKEN,
    release: { name: process.env.VERCEL_GIT_COMMIT_SHA },
    widenClientFileUpload: true,
    // Server requests are not traced, so skip the build-time tracing instrumentation.
    buildTimeInstrumentation: false,
    telemetry: false,
    silent: true,
    errorHandler: (error) => console.warn(`Sentry source map upload failed: ${error.message}`),
  })
  : nextConfig
