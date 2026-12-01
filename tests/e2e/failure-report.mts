import type { Page } from "@playwright/test";
import { scrubText } from "../../lib/sentry/scrub";

const MAX_ERRORS = 20;
const MAX_SNAPSHOT_LINES = 150;

/** Records the browser errors of `page` from now on, for describeFailure. */
export function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(`Uncaught ${error.message}`));
  return errors;
}

/**
 * What a failed test left on screen, as text for the job log: the path, the
 * browser's errors, and the page's accessibility tree. Traces and screenshots
 * stay off because they hold Clerk session tokens, so this is the record of a
 * failure. scrubText removes emails and anything that looks like a credential,
 * and a provider's page is named but not read.
 */
export async function describeFailure(page: Page, errors: string[], appUrl: string) {
  const lines: string[] = [];
  const url = page.isClosed() ? undefined : new URL(page.url());
  if (!url) lines.push("Page: closed");
  else if (url.protocol === "about:") lines.push("Page: none opened");
  else if (url.origin !== new URL(appUrl).origin) lines.push(`Page: ${url.origin} (outside the app, not read)`);
  else lines.push(`Page: ${url.pathname}${url.search ? " (query removed)" : ""}`);

  lines.push(`Browser errors: ${errors.length || "none"}`);
  for (const error of errors.slice(-MAX_ERRORS)) lines.push(`  ${error.split("\n")[0]}`);

  if (url?.origin === new URL(appUrl).origin) {
    const tree = await page.locator("body").ariaSnapshot({ timeout: 5000 }).catch((error: Error) => `(unavailable: ${error.message.split("\n")[0]})`);
    const rows = tree.split("\n");
    lines.push("Accessibility tree:", ...rows.slice(0, MAX_SNAPSHOT_LINES).map((row) => `  ${row}`));
    if (rows.length > MAX_SNAPSHOT_LINES) lines.push(`  (${rows.length - MAX_SNAPSHOT_LINES} more lines)`);
  }
  return scrubText(lines.join("\n"));
}
