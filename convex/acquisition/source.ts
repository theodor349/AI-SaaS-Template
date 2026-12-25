// Where a visitor came from: a tag in the link they followed, or the referring site's
// host. The proxy, the sign-up form and Convex share these rules, so a source has the
// same name everywhere. A tag or a referrer can hold personal data, so only a short,
// lowercase name survives; see docs/internals/visitor-sources.md.

// A visit without a tag or a referrer, such as a typed address or a link in an app.
export const DIRECT = "direct";
// A tag or host that isn't a usable name, or one over the daily limit on sources.
export const OTHER = "other";
// A sign-up or purchase whose source didn't reach us.
export const UNKNOWN = "unknown";

const maxTagLength = 30;
const maxSourceLength = 60;

// Needs a letter, so a phone number or another numeric ID doesn't pass.
export function isSource(value: string) {
  return value.length <= maxSourceLength && /^(?=.*[a-z])[a-z0-9][a-z0-9._-]*$/.test(value);
}

function parseUrl(value: string) {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function tagOf(url: URL) {
  const tag = (url.searchParams.get("ref") || url.searchParams.get("utm_source"))?.trim().toLowerCase();
  if (!tag) return null;
  return tag.length <= maxTagLength && isSource(tag) ? tag : OTHER;
}

// The source of a page opened at `href` from `referrer`.
export function sourceOf(href: string, referrer: string | null): string {
  const url = new URL(href);
  const tag = tagOf(url);
  if (tag) return tag;
  const from = referrer ? parseUrl(referrer) : null;
  if (!from) return DIRECT;
  // Opened from one of the app's own pages, whose address may still hold the tag.
  if (from.host === url.host) return tagOf(from) ?? UNKNOWN;
  const host = from.hostname.toLowerCase().replace(/^www\./, "");
  return isSource(host) ? host : OTHER;
}
