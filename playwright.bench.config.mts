import { defineConfig } from "@playwright/test";
import base from "./playwright.config.mjs";

// Benchmarks in tests/e2e/bench: real-time measurements against this worktree's
// stack, run with `pnpm bench:reconnect`. They report numbers instead of passing
// or failing on them, so CI and the E2E commands leave them out.
export default defineConfig({
  ...base,
  testDir: "./tests/e2e/bench",
  testMatch: "*.bench.mts",
  projects: [{ name: "bench" }],
  // One worker per scenario, so the slowest scenario sets the run's length.
  fullyParallel: true,
  workers: 4,
  timeout: 20 * 60_000,
});
