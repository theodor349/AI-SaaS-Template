---
name: write-e2e
description: How to write or change a Playwright E2E test in tests/e2e, with the shared fixtures for test users, sign-in, Convex and billing state, and the rules that keep a test from flaking. Use when adding a spec, adding a test to one, or fixing a flaky or failing E2E test.
---

# Write an E2E test

A spec imports everything from [`tests/e2e/fixtures.mts`](../../../tests/e2e/fixtures.mts). Lint rejects a spec that imports Playwright's `test`, Clerk's testing helpers, the Polar SDK, a Convex client or the test user scripts directly, because the fixtures add cleanup and wait out the rate limits that every worktree and CI run share.

```ts
import { expect, openAs, test } from "./fixtures.mjs";

test("a Pro user renames a project", async ({ page, createUser }) => {
  const user = await createUser({ plan: "lifetime" });
  await openAs(page, user, "/app");
  await page.getByRole("button", { name: "Rename project" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Launch plan");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { name: "Launch plan" })).toBeVisible();
});
```

[`notes.spec.mts`](../../../tests/e2e/notes.spec.mts) is the reference for a feature with data, and [`billing.spec.mts`](../../../tests/e2e/billing.spec.mts) for billing states. Each export in `fixtures.mts` has a comment that says how to use it.

## What to use

| You need | Use |
|---|---|
| A user, deleted after the test | `createUser()`, or `createUser({ plan })` for a paid one |
| That user signed in on a page | `openAs(page, user, path)`, or `signIn(page, user)` on a page that is already open |
| A second browser | `newVisitor()` |
| To call a Convex function as the signed-in user | `convexAs(page)` |
| To call an internal Convex function | `admin.query`, `admin.mutation` |
| A subscription state such as canceled, ended or switching | `billing.publish(user, state)` |
| To hold, replace or count what the backend sends, answer an action, or cut the connection | the `sync` fixture |
| To delete something the test created outside the browser | `cleanup(() => ...)` |
| To prove a state never flashed | `watchForText(page, pattern)` |
| Polar's sandbox API | `polarSandbox()`, and `openSandboxCheckout` for a real checkout |

Add a helper to `fixtures.mts` when a second spec needs the same thing. A helper only one spec uses stays in that spec.

## What belongs in an E2E test

An E2E test proves a flow through the real stack: sign-in, Convex, billing state, routing. Test a page's states with mocked data, anything behind a timer, and pending or loading states as vitest component tests with [`tests/component/render.tsx`](../../../tests/component/render.tsx), [`tests/component/fake-convex.ts`](../../../tests/component/fake-convex.ts) and `vi.useFakeTimers()`, as [`app/(protected)/billing/page.test.tsx`](../../../app/(protected)/billing/page.test.tsx) does. Don't use `page.clock`, check sizes or positions unless the size is the bug, check copy for its own sake, or repeat a test at a second width. A screenshot for a PR comes from `captureEvidence`, which does nothing in CI, so don't resize or switch themes only for it.

## Rules that keep tests from flaking

- Never wait a fixed time. Wait for what the user would see, with `expect(locator)` or `expect.poll`. To prove something did not happen, check at a later point that is itself awaited, such as the next thing that did happen.
- A server-rendered page shows its buttons before it has hydrated. After `page.goto`, wait for live data or a signed-in control before the first click, or call `appReady(page)` on a public page.
- Find elements by role or label. Give a repeated card or row a helper in the spec, as `note()` does.
- Let fixtures clean up. Their teardown gets its own time after a test times out, which a `finally` in the test body does not.
- Each real Polar call spends a limit shared by all worktrees and CI. Seed billing state with `createUser({ plan })` and `billing.publish`, and reach the sandbox only when the test is about the real checkout. [`playwright.config.mts`](../../../playwright.config.mts) runs the tests tagged `@polar` or `@serial` one at a time and the rest in parallel. Tag a test `@serial` when it reaches the sandbox without opening a checkout, as a withdrawal's refund or an account deletion's billing cleanup does, so it runs alone but stays in pull request and nightly runs.
- Tag a test `@polar` when it calls `polarSandbox()` or `openSandboxCheckout`, or sends a real `billing/polar:checkout` or `recover` on to the backend. A test with both tags takes `{ tag: ["@critical", "@polar"] }`. Pull request runs, the nightly critical run and `pnpm test:e2e:affected` leave `@polar` tests out unless the change touches an area marked `polar` in [`tests/e2e/spec-map.json`](../../../tests/e2e/spec-map.json) or a spec that has them. The Sunday full run and the `run-e2e-full` label run them. A unit test fails when a test calls the sandbox without the tag. Don't tag a test that only uses seeded billing state.
- Name the phases of a long test with `test.step`. The run prints each step with its duration, so a slow or failed phase shows by name.
- Tag a test `@critical` only when its failure would cost money, leak data, lock users out, or break a legal duty.

## Run it

- `pnpm test:e2e <spec>` runs one spec against this worktree's stack, with its `@polar` tests. The PR's `run-e2e` CI run covers the rest of the `pnpm test:e2e:affected` selection, so don't run the whole selection locally.
- Only one run should use the Polar sandbox at a time. Before a run that includes `@polar` tests, check `gh run list --workflow e2e.yml` and wait for a run in progress to finish.
- Before a new or rewritten test merges, run it five times with `pnpm test:e2e <spec> -g "<title>" --repeat-each 5`. Every repeat creates its users again on the shared Clerk instance, so repeat single tests and never the suite.
- A failed test prints the path it was on, the browser's errors and the page's accessibility tree, with emails and credentials removed. Traces and screenshots stay off because they hold session tokens. Read that output before rerunning.
- Give a new spec an area in [`tests/e2e/spec-map.json`](../../../tests/e2e/spec-map.json), or every change to its code runs the full suite in CI.
