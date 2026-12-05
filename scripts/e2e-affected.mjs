import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { basename, matchesGlob } from "node:path";
import { runHeavy } from "./heavy-command.mjs";

const specMap = JSON.parse(readFileSync(new URL("../tests/e2e/spec-map.json", import.meta.url), "utf8"));
const matchesAny = (file, patterns) => patterns.some((pattern) => matchesGlob(file, pattern));

// The tag of the tests that call the real Polar sandbox. Its rate limit is
// shared by every worktree and CI run, so a run leaves them out unless the
// change touches real checkout.
const polarTag = "@polar";

/** @param {string} file a spec's path relative to the repository root */
function hasPolarTests(file) {
  const url = new URL(`../${file}`, import.meta.url);
  return existsSync(url) && readFileSync(url, "utf8").includes(polarTag);
}

/**
 * Picks the E2E specs a change needs on top of the @critical tests, using the
 * rules in tests/e2e/spec-map.json. fullSuiteReason is set when the change
 * needs the full suite; specs still lists what the other files map to.
 * polarReason is set when the change also needs the @polar tests.
 * @param {string[]} changedFiles paths relative to the repository root
 */
export function selectSpecs(changedFiles, map = specMap) {
  /** @type {string | undefined} */
  let fullSuiteReason;
  /** @type {string | undefined} */
  let polarReason;
  /** @type {Map<string, string>} spec name to the first file that selected it */
  const specs = new Map();
  const add = (spec, file) => specs.has(spec) || specs.set(spec, file);
  for (const file of changedFiles) {
    if (matchesGlob(file, "tests/e2e/*.spec.mts")) {
      add(basename(file), file);
      if (hasPolarTests(file)) polarReason ??= `${file} has ${polarTag} tests`;
      continue;
    }
    if (matchesAny(file, map.criticalOnly)) continue;
    const areas = map.areas.filter((area) => matchesAny(file, area.paths));
    // Before fullSuite, so a shared file in a polar area still runs the @polar tests.
    const polarArea = areas.find((area) => area.polar);
    if (polarArea) polarReason ??= `${file} is in the area "${polarArea.area}"`;
    if (matchesAny(file, map.fullSuite)) {
      fullSuiteReason ??= `${file} is a shared file`;
      continue;
    }
    if (areas.length === 0) fullSuiteReason ??= `no rule maps ${file}`;
    for (const area of areas) for (const spec of area.specs) add(spec, file);
  }
  return {
    fullSuiteReason,
    polarReason,
    specs: [...specs].map(([spec, file]) => ({ spec, file })).sort((a, b) => a.spec.localeCompare(b.spec)),
  };
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A Playwright --grep pattern for the @critical tests plus every test in the
 * given spec files. Playwright ANDs file arguments with --grep, so the files go
 * into the pattern: it matches a string that holds the project name, the spec
 * file name, the titles, and the tags, separated by spaces.
 * @param {string[]} specs spec file names, such as "billing.spec.mts"
 */
export function grepFor(specs) {
  if (specs.length === 0) return "@critical";
  return `@critical|(^|\\s)(${specs.map(escapeRegExp).join("|")})(\\s|$)`;
}

/**
 * The Playwright filters for a selection. Playwright runs the tests that match
 * grep and don't match grepInvert, and an empty filter is not passed. grep is
 * empty for the full suite. grepInvert leaves out the @polar tests, the
 * @critical ones too, unless the change needs them.
 * @param {ReturnType<typeof selectSpecs>} selection
 * @param {boolean} runsFullSuite false for a local run, which leaves the full suite to CI
 */
export function filtersFor({ fullSuiteReason, polarReason, specs }, runsFullSuite) {
  return {
    grep: fullSuiteReason && runsFullSuite ? "" : grepFor(specs.map(({ spec }) => spec)),
    grepInvert: polarReason ? "" : polarTag,
  };
}

/**
 * @param {ReturnType<typeof selectSpecs>} selection
 * @param {boolean} runsFullSuite false for a local run, which leaves the full suite to CI
 * @param {string} verb "Running", or "Would run" for --list
 */
export function describeSelection({ fullSuiteReason, polarReason, specs }, runsFullSuite, verb = "Running") {
  const reason = `${fullSuiteReason} in tests/e2e/spec-map.json`;
  const lines = [];
  if (fullSuiteReason && runsFullSuite) lines.push(`${verb} the full suite: ${reason}.`);
  else {
    if (fullSuiteReason) lines.push(`CI runs the full suite for this change: ${reason}. pnpm test:e2e runs it here.`);
    if (specs.length === 0) lines.push(`${verb} the @critical tests only. No changed file maps to a spec.`);
    else lines.push(`${verb} the @critical tests plus ${specs.length} spec(s):`, ...specs.map(({ spec, file }) => `  ${spec} (${file})`));
  }
  lines.push(polarReason
    ? `This selection includes the ${polarTag} tests, which call the real Polar sandbox: ${polarReason}.`
    : `This selection leaves out the ${polarTag} tests, which call the real Polar sandbox. A change to a polar area in tests/e2e/spec-map.json, or to a spec that has them, runs them.`);
  return lines.join("\n");
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
const lines = (output) => output.split("\n").filter(Boolean);

/**
 * Files that differ between base and the working tree, including staged,
 * unstaged, and untracked files. --no-renames lists both sides of a rename.
 * @param {string} base
 */
function changedFiles(base) {
  return [...new Set([...lines(git("diff", "--name-only", "--no-renames", base)), ...lines(git("ls-files", "--others", "--exclude-standard"))])];
}

const usage = `Usage: pnpm test:e2e:affected [--base <rev>] [--list | --github-output] [playwright options]

Runs the @critical E2E tests plus the specs tests/e2e/spec-map.json maps to the
files changed since <rev>, including uncommitted and untracked files. <rev>
defaults to the merge base with origin/main; fetch origin first. When a change
needs the full suite, this says so and leaves it to CI. The @polar tests, which
call the real Polar sandbox, run only when the change touches a polar area of
the map or a spec that has them. Other options go to playwright test. Like
pnpm test:e2e, the run waits for machine headroom and runs in its own systemd
scope where available (see scripts/heavy-command.mjs).

--list prints the selection and exits without running Playwright, so it needs
no running stack.

--github-output is for CI: instead of running Playwright, it writes the --grep
pattern to $GITHUB_OUTPUT as grep, empty when the change needs the full suite,
and the --grep-invert pattern as grep_invert, empty when the @polar tests run.`;

async function main(args) {
  let base;
  let githubOutput = false;
  let list = false;
  const playwrightArgs = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--base") {
      base = args[++i];
      if (!base) throw new Error("--base needs a revision.");
    } else if (args[i] === "--github-output") githubOutput = true;
    else if (args[i] === "--list") list = true;
    else if (args[i] === "--help" || args[i] === "-h") {
      console.log(usage);
      return 0;
    } else playwrightArgs.push(args[i]);
  }
  base ??= git("merge-base", "origin/main", "HEAD").trim();

  const selection = selectSpecs(changedFiles(base));
  console.log(describeSelection(selection, githubOutput, list ? "Would run" : "Running"));
  if (list) return 0;
  const { grep, grepInvert } = filtersFor(selection, githubOutput);

  if (githubOutput) {
    const file = process.env.GITHUB_OUTPUT;
    if (!file) throw new Error("--github-output needs GITHUB_OUTPUT, which GitHub Actions sets.");
    appendFileSync(file, `grep=${grep}\ngrep_invert=${grepInvert}\n`);
    return 0;
  }
  const filterArgs = [...(grep ? ["--grep", grep] : []), ...(grepInvert ? ["--grep-invert", grepInvert] : [])];
  return runHeavy({ label: "pnpm test:e2e:affected", command: "pnpm", args: ["exec", "playwright", "test", ...filterArgs, ...playwrightArgs] });
}

if (import.meta.main) {
  main(process.argv.slice(2)).then(
    (code) => { process.exitCode = code; },
    (error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    },
  );
}
