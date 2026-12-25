import { expect, test } from "vitest";
import { signUpMetadata } from "./sign-up-source";

const app = "https://app.example.com";

test("sign-up carries the source the visitor arrived with", () => {
  expect(signUpMetadata({ href: `${app}/?ref=reddit`, referrer: "" })).toEqual({ signUpSource: "reddit" });
  expect(signUpMetadata({ href: `${app}/sign-up`, referrer: "https://news.ycombinator.com/" })).toEqual({ signUpSource: "news.ycombinator.com" });
});

test("returning from Google mid sign-up doesn't replace the source with Google", () => {
  expect(signUpMetadata({ href: `${app}/sign-up/sso-callback`, referrer: "https://accounts.google.com/" })).toBeUndefined();
});
