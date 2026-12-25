import { fetchMutation } from "convex/nextjs";
import { userAgent, type NextRequest } from "next/server";
import { api } from "@/convex/_generated/api";
import { sourceOf } from "@/convex/acquisition/source";
import { maintenanceMode } from "@/lib/maintenance";
import { PUBLIC_PATHS, searchIndexingAllowed } from "@/lib/seo";

// Next's list covers search engines and link previews; these are the names other
// crawlers, monitors and HTTP clients put in their user agent.
// Cubot is a phone brand.
const automated = /(?<!cu)bot|crawl|spider|scrape|preview|monitor|headless|lighthouse|python|curl|wget|http-?client/i;

// Whether a request is someone arriving on a public page of the public production
// deployment. Links inside the app load no document, and a browser marks a document
// loaded from the app's own pages as same-origin, so neither counts again. Every current
// browser sends the Sec-Fetch headers, and most scripts don't.
export function isVisit(request: NextRequest) {
  const { headers, nextUrl } = request;
  return searchIndexingAllowed()
    && !maintenanceMode
    && request.method === "GET"
    && PUBLIC_PATHS.includes(nextUrl.pathname)
    && headers.get("sec-fetch-dest") === "document"
    && headers.get("sec-fetch-mode") === "navigate"
    && headers.get("sec-fetch-site") !== "same-origin"
    && !(headers.get("sec-purpose") ?? headers.get("purpose") ?? "").includes("prefetch")
    && !userAgent(request).isBot
    && !automated.test(headers.get("user-agent") || "bot");
}

// Adds the visit to its source's total. Only the source leaves this function. A failure
// is logged and never reaches the visitor.
export async function recordVisit(request: NextRequest) {
  try {
    await fetchMutation(api.acquisition.counts.recordVisit, {
      source: sourceOf(request.nextUrl.href, request.headers.get("referer")),
    });
  } catch (error) {
    console.error("Counting a visit failed", error);
  }
}
