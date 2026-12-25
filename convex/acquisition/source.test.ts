import { expect, test } from "vitest";
import { isSource, sourceOf } from "./source";

const page = "https://app.example.com/";

test.each([
  ["a tag wins over the referrer", `${page}?ref=reddit`, "https://news.ycombinator.com/item?id=1", "reddit"],
  ["utm_source works as a tag", `${page}?utm_source=X&utm_medium=social`, null, "x"],
  ["a tag is trimmed and lowercased", `${page}?ref=%20Reddit-Launch%20`, null, "reddit-launch"],
  ["an empty tag falls back", `${page}?ref=&utm_source=hn`, null, "hn"],
  ["a referrer keeps only its host", page, "https://www.reddit.com/user/jane?email=jane@example.com", "reddit.com"],
  ["an Android app is named by its package", page, "android-app://com.reddit.frontpage/", "com.reddit.frontpage"],
  ["no tag or referrer is direct", page, null, "direct"],
  ["an unreadable referrer is direct", page, "about", "direct"],
  ["an IP address is not stored", page, "http://192.168.1.10/", "other"],
  ["the tag survives in the app's own referrer", `${page}sign-up`, `${page}?ref=reddit`, "reddit"],
  ["the app itself is never a source", `${page}sign-up`, `${page}terms`, "unknown"],
])("%s", (_name, href, referrer, source) => {
  expect(sourceOf(href, referrer)).toBe(source);
});

test.each(["jane@example.com", "+4512345678", "12345678", "a b", "<script>", "a".repeat(31), "../x"])(
  "the tag %s, which could hold personal data or junk, is not kept", (tag) => {
    expect(sourceOf(`${page}?ref=${encodeURIComponent(tag)}`, "https://reddit.com/")).toBe("other");
  });

test("a stored source is a short lowercase name", () => {
  expect(isSource("news.ycombinator.com")).toBe(true);
  for (const value of ["", "Reddit", "1", "a".repeat(61), "a/b"]) expect(isSource(value)).toBe(false);
});
