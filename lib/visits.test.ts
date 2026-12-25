import { fetchMutation } from "convex/nextjs";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { isVisit, recordVisit } from "./visits";

vi.mock("convex/nextjs", () => ({ fetchMutation: vi.fn() }));

const chrome = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";
const arriving = {
  "sec-fetch-dest": "document", "sec-fetch-mode": "navigate", "sec-fetch-site": "cross-site", "user-agent": chrome,
};
const request = (path = "/", headers: Record<string, string> = {}, method = "GET") =>
  new NextRequest(`https://app.example.com${path}`, { method, headers: { ...arriving, ...headers } });

beforeEach(() => vi.stubEnv("ALLOW_SEARCH_INDEXING", "true"));
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

test("someone arriving on a public page is a visit", () => {
  for (const path of ["/", "/?ref=reddit", "/privacy"]) expect(isVisit(request(path)), path).toBe(true);
  // A typed address or a bookmark.
  expect(isVisit(request("/", { "sec-fetch-site": "none" }))).toBe(true);
  expect(isVisit(request("/", { "user-agent": `${chrome} CUBOT X70` }))).toBe(true);
});

test("local, E2E and hosted development stacks count nothing", () => {
  vi.stubEnv("ALLOW_SEARCH_INDEXING", undefined);
  expect(isVisit(request())).toBe(false);
});

test("app pages, moves inside the app, prefetches and non-page requests are not visits", () => {
  for (const path of ["/app", "/sign-up", "/billing", "/robots.txt"]) expect(isVisit(request(path)), path).toBe(false);
  expect(isVisit(request("/", { "sec-fetch-site": "same-origin" }))).toBe(false);
  expect(isVisit(request("/", { "sec-purpose": "prefetch;prerender" }))).toBe(false);
  expect(isVisit(request("/", { "sec-fetch-dest": "empty", "sec-fetch-mode": "cors" }))).toBe(false);
  expect(isVisit(request("/", {}, "HEAD"))).toBe(false);
});

test.each([
  "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)", "Slackbot-LinkExpanding 1.0",
  "Mozilla/5.0 AppleWebKit/537.36; compatible; ClaudeBot/1.0", "Mozilla/5.0 HeadlessChrome/143.0.0.0", "python-requests/2.32", "curl/8.5.0", "",
])("the user agent %j is a bot", (agent) => {
  expect(isVisit(request("/", { "user-agent": agent }))).toBe(false);
});

test("only the source is sent, never the address, the referrer or the browser", async () => {
  await recordVisit(request("/?email=jane@example.com", { referer: "https://www.reddit.com/user/jane/comments/1", "x-forwarded-for": "203.0.113.7" }));
  expect(vi.mocked(fetchMutation).mock.lastCall?.slice(1)).toEqual([{ source: "reddit.com" }]);
});

test("a failure to count is logged and doesn't reject", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(fetchMutation).mockRejectedValueOnce(new Error("offline"));
  await expect(recordVisit(request())).resolves.toBeUndefined();
  expect(logged).toHaveBeenCalledOnce();
});
