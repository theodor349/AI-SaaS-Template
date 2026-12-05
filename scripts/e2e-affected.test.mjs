import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { describeSelection, filtersFor, grepFor, selectSpecs } from "./e2e-affected.mjs";

const specNames = (files) => {
  const selection = selectSpecs(files);
  assert.equal(selection.fullSuiteReason, undefined);
  return selection.specs.map(({ spec }) => spec);
};

test("a changed spec runs that spec", () => {
  assert.deepEqual(specNames(["tests/e2e/notes.spec.mts"]), ["notes.spec.mts"]);
});

test("mapped files run every spec of their areas, once", () => {
  assert.deepEqual(specNames(["app/(protected)/billing/page.tsx"]), [
    "billing-loading.spec.mts",
    "billing.spec.mts",
    "landing.spec.mts",
    "withdrawal.spec.mts",
  ]);
  assert.deepEqual(specNames(["convex/notes/notes.ts", "app/(protected)/app/_components/note-card.tsx", "tests/e2e/notes.spec.mts"]), [
    "app.spec.mts",
    "notes.spec.mts",
  ]);
  // In two areas: the legal pages and consent.
  assert.deepEqual(specNames(["app/(legal)/_components/cookie-preferences-button.tsx"]), [
    "consent.spec.mts",
    "legal.spec.mts",
    "security-headers.spec.mts",
    "server-errors.spec.mts",
  ]);
});

test("docs, agent files, and unit tests add nothing beyond @critical", () => {
  assert.deepEqual(
    specNames([
      "README.md",
      "AGENTS.md",
      "docs/deployment.md",
      ".agents/skills/complete-worktree/SKILL.md",
      ".claude/skills/implement",
      "app/(protected)/billing/page.test.tsx",
      "convex/notes/notes.test.ts",
      "scripts/bootstrap.test.mjs",
      "tests/integration/polar-webhooks.test.mjs",
    ]),
    [],
  );
});

test("an empty diff runs @critical only", () => {
  assert.deepEqual(specNames([]), []);
});

// The legal pages render these, unlike Markdown at the root or in docs/.
test("rendered Markdown runs its pages' specs", () => {
  assert.deepEqual(specNames(["content/legal/terms.md"]), ["consent.spec.mts", "legal.spec.mts"]);
});

// A local run leaves the full suite to CI and runs the specs the other files map to.
test("shared files run the full suite, and the other files still map to specs", () => {
  for (const file of [
    ".github/workflows/e2e.yml",
    "package.json",
    "pnpm-lock.yaml",
    "playwright.config.mts",
    "tests/e2e/checkout.mts",
    "tests/e2e/global-setup.mts",
    "scripts/bootstrap.mjs",
    "scripts/bootstrap/state.mjs",
    "app/layout.tsx",
    "app/(protected)/layout.tsx",
    "components/auth/auth-boundary.tsx",
    "components/consent/consent-provider.tsx",
    "convex/schema.ts",
    "convex/billing/entitlement.ts",
    "proxy.ts",
  ]) {
    const selection = selectSpecs(["docs/deployment.md", file, "tests/e2e/notes.spec.mts"]);
    assert.deepEqual(
      { fullSuiteReason: selection.fullSuiteReason, specs: selection.specs },
      { fullSuiteReason: `${file} is a shared file`, specs: [{ spec: "notes.spec.mts", file: "tests/e2e/notes.spec.mts" }] },
      file,
    );
  }
});

test("runtime code that no rule maps runs the full suite", () => {
  for (const file of ["components/ui/button.tsx", "convex/lib/retry.ts", "convex/account/users.ts", "lib/utils.tsx", "app/robots.ts", "public/sw.js"]) {
    assert.deepEqual(selectSpecs([file]), { fullSuiteReason: `no rule maps ${file}`, polarReason: undefined, specs: [] }, file);
  }
});

// The @polar tests call the real Polar sandbox, whose rate limit every run shares.
test("a change runs the @polar tests only when it touches a polar area or a spec that has them", () => {
  const polarReason = (...files) => selectSpecs(files).polarReason;
  for (const file of ["app/(protected)/billing/page.tsx", "convex/billing/polar.ts", "lib/billing/plans.ts", "components/billing/pricing.tsx"]) {
    assert.equal(polarReason("README.md", file), `${file} is in the area "Billing, checkout, plans"`, file);
  }
  for (const spec of ["account", "billing", "landing"]) {
    assert.equal(polarReason(`tests/e2e/${spec}.spec.mts`), `tests/e2e/${spec}.spec.mts has @polar tests`);
  }
  for (const file of [
    "tests/e2e/notes.spec.mts",
    "tests/e2e/withdrawal.spec.mts",
    "tests/e2e/deleted.spec.mts",
    "convex/notes/notes.ts",
    "app/sign-up/page.tsx",
    "convex/billing/polar.test.ts",
    "tests/integration/polar-webhooks.test.mjs",
    "docs/deployment.md",
  ]) {
    assert.equal(polarReason(file), undefined, file);
  }
});

test("a shared file runs the full suite without the @polar tests, unless it is also in a polar area", () => {
  for (const file of ["package.json", "pnpm-lock.yaml", ".github/workflows/e2e.yml", "tests/e2e/fixtures.mts", "convex/schema.ts", "components/ui/button.tsx"]) {
    const selection = selectSpecs([file]);
    assert.ok(selection.fullSuiteReason, file);
    assert.equal(selection.polarReason, undefined, file);
    assert.deepEqual(filtersFor(selection, true), { grep: "", grepInvert: "@polar" }, file);
  }
  for (const file of ["convex/billing/entitlement.ts", "tests/e2e/checkout.mts"]) {
    const selection = selectSpecs([file]);
    assert.equal(selection.fullSuiteReason, `${file} is a shared file`);
    assert.equal(selection.polarReason, `${file} is in the area "Billing, checkout, plans"`);
    assert.deepEqual(filtersFor(selection, true), { grep: "", grepInvert: "" }, file);
  }
});

test("the filters leave out @polar tests by default, including the @critical ones", () => {
  assert.deepEqual(filtersFor(selectSpecs([]), true), { grep: "@critical", grepInvert: "@polar" });
  assert.deepEqual(filtersFor(selectSpecs(["convex/notes/notes.ts"]), true), { grep: grepFor(["app.spec.mts", "notes.spec.mts"]), grepInvert: "@polar" });
  const billing = selectSpecs(["convex/billing/polar.ts"]);
  assert.deepEqual(filtersFor(billing, true), { grep: grepFor(billing.specs.map(({ spec }) => spec)), grepInvert: "" });
  // A local run leaves the full suite to CI and keeps the same rule for @polar.
  assert.deepEqual(filtersFor(selectSpecs(["package.json"]), false), { grep: "@critical", grepInvert: "@polar" });
});

test("the selection says whether the @polar tests run, and why", () => {
  assert.match(describeSelection(selectSpecs(["convex/notes/notes.ts"]), true), /^This selection leaves out the @polar tests/m);
  assert.match(describeSelection(selectSpecs(["package.json"]), true), /^Running the full suite: .+\nThis selection leaves out the @polar tests/);
  assert.match(
    describeSelection(selectSpecs(["convex/billing/polar.ts"]), true),
    /^This selection includes the @polar tests, which call the real Polar sandbox: convex\/billing\/polar\.ts is in the area "Billing, checkout, plans"/m,
  );
});

// A sandbox test without the tag would join every pull request and nightly run.
test("every test that calls the Polar sandbox is tagged @polar", () => {
  const directory = new URL("../tests/e2e/", import.meta.url);
  const untagged = readdirSync(directory).filter((name) => name.endsWith(".spec.mts")).flatMap((name) =>
    readFileSync(new URL(name, directory), "utf8").split(/^(?=test\()/m)
      .filter((source) => /polarSandbox\(|openSandboxCheckout\(|billing\.polar\.recover/.test(source) && !source.split("\n", 1)[0].includes("@polar"))
      .map((source) => `${name}: ${source.split("\n", 1)[0]}`));
  assert.deepEqual(untagged, []);
});

test("the grep selects @critical tests and whole spec files, not specs with a longer name", () => {
  const grep = new RegExp(grepFor(["billing.spec.mts", "export.spec.mts"]));
  // Playwright's string: the project, file, titles, and tags joined by spaces.
  assert.match(" polar billing.spec.mts yearly-to-monthly requires confirmation", grep);
  assert.match(" parallel notes.spec.mts a Pro user creates notes @critical", grep);
  assert.doesNotMatch(" polar billing-loading.spec.mts billing remains visible", grep);
  assert.doesNotMatch(" parallel data-export.spec.mts users download their data", grep);
  assert.equal(grepFor([]), "@critical");
});

test("the map names only existing specs and gives every spec an area", () => {
  const map = JSON.parse(readFileSync(new URL("../tests/e2e/spec-map.json", import.meta.url), "utf8"));
  const specs = readdirSync(new URL("../tests/e2e/", import.meta.url)).filter((name) => name.endsWith(".spec.mts"));
  const mapped = new Set(map.areas.flatMap((area) => area.specs));
  assert.deepEqual([...mapped].filter((spec) => !specs.includes(spec)), [], "the map names specs that do not exist");
  assert.deepEqual(specs.filter((spec) => !mapped.has(spec)), [], "specs without an area in tests/e2e/spec-map.json");
});

test("--list prints the selection without Playwright or a running stack", () => {
  // Playwright's config refuses to load without this worktree's stack, and its
  // own --list output would follow the selection.
  const output = execFileSync(process.execPath, [fileURLToPath(new URL("./e2e-affected.mjs", import.meta.url)), "--list", "--base", "HEAD"], { encoding: "utf8" });
  assert.match(output, /^Would run the @critical tests/m);
  assert.doesNotMatch(output, /Listing tests|Local test configuration/);
});
