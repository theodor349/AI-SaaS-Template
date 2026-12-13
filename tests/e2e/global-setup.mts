import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { clerkSetup } from "@clerk/testing/playwright";
import { chromium } from "@playwright/test";
import { SIGNED_IN_ROUTES } from "../../lib/auth";
import { bootstrapPaths, readState } from "../../scripts/bootstrap/state.mjs";
import { seedPaidTestUser } from "../../scripts/billing-test-fixtures.mjs";
import { createClerkTestUser } from "../../scripts/clerk-test-user.mjs";
import { resolveLocalTestConfig } from "../../scripts/local-test-config.mjs";
import { signInWithTicket } from "./sign-in.mjs";

const PUBLIC_ROUTES = ["/", "/sign-in", "/sign-up", "/privacy", "/terms", "/cookies", "/e2e/crash", "/e2e/popover", "/warm-up-not-found"];

// `next dev` compiles a route on its first request. Requesting every route here
// keeps that wait out of the first test to open each one, where three workers
// compiling at once can use up a test's time on a busy machine. Signed-in routes
// redirect a signed-out request before they compile, so a signed-in browser
// opens those, as a user with seeded paid access: the pages then render in full
// and the backend calls Polar for nothing. A stack stays warm until it restarts,
// so each bootstrap run is warmed once. A production build has nothing to compile.
async function warmUpRoutes(local: ReturnType<typeof resolveLocalTestConfig>, stack: ReturnType<typeof readState>) {
  if (stack?.productionBuild) return;
  const run = `${stack?.pid}:${stack?.processStart}`;
  const marker = join(local.config.root, ".playwright/warmed-stack");
  try {
    if (readFileSync(marker, "utf8") === run) return;
  } catch { /* Not warmed yet. */ }

  const appUrl = local.config.env.APP_URL;
  for (const route of PUBLIC_ROUTES) {
    await fetch(`${appUrl}${route}`, { redirect: "manual", signal: AbortSignal.timeout(120_000) });
  }
  const user = await createClerkTestUser(local);
  const browser = await chromium.launch();
  try {
    await seedPaidTestUser(user);
    const page = await browser.newPage({ baseURL: appUrl });
    await page.goto("/");
    await signInWithTicket(page, user);
    for (const route of SIGNED_IN_ROUTES) await page.goto(route, { timeout: 120_000 });
  } finally {
    await browser.close();
    await user.cleanup();
  }
  mkdirSync(dirname(marker), { recursive: true });
  writeFileSync(marker, run);
}

// Fetches one Clerk testing token for the run. clerkSetup stores it in process.env,
// which every Playwright worker inherits.
export default async function globalSetup() {
  const local = resolveLocalTestConfig();
  // Do not reuse another instance's testing token or API override from the shell.
  delete process.env.CLERK_TESTING_TOKEN;
  delete process.env.CLERK_FAPI;
  delete process.env.CLERK_API_URL;
  try {
    await clerkSetup({ publishableKey: local.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY, secretKey: local.env.CLERK_SECRET_KEY, dotenv: false });
  } catch {
    throw new Error("Clerk testing-token setup failed. Check the worktree's development credentials; provider error details are omitted.");
  }
  const stack = readState(bootstrapPaths(local.config.root).state);
  if (!stack?.productionBuild) {
    console.log("Note: this stack runs next dev. CI tests a production build, which pnpm bootstrap --detach --production-build starts.");
  }
  // Tests pass on a cold stack too, so a failed warm-up must not fail the run.
  await warmUpRoutes(local, stack).catch((error: Error) => console.warn(`Route warm-up did not finish: ${error.message}`));
}
