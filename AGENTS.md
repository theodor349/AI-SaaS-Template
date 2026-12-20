# AI SaaS Template

This template provides shared architecture, UI patterns, and an agent-friendly development environment for downstream projects. Changes here may be carried into those projects.

## Tech stack

- Next.js
- Convex
- Polar
- Clerk
- Shadcn
- Tailwind

## Principles

- Choose architecture and dependencies that Theodor and the maintainers can readily inspect and understand.
- Consider the performance impact of data subscriptions, rendering, and animations when making changes.
- Support agents working in parallel without interfering with each other. Report useful improvements to the development setup to a maintainer.

## A small glossary

- **maintainer** means Theodor or another person developing the project and directing the agent.
- **user** means a person using an application built from this template.
- **agent** means a coding agent working on the project, including you.
- **environment** means a worktree's running Next.js and Convex services and local state. The machine and hosted provider resources may be shared.

## The ways to hurt yourself

1. Never kill processes solely by matching a name, path, or worktree string. Multiple agents and dev servers share this machine, and those matches can include unrelated processes or the agent itself. Stop bootstrap with `pnpm bootstrap:stop`, which verifies the recorded supervisor before signaling it, so it cleans up its managed services. Ctrl+C also stops a run in its original terminal. If the supervisor dies without shutting down, its watchdog process reclaims the service process groups and Tailscale routes its state file recorded, and `bootstrap:stop` does the same for anything left after that. If manual cleanup is necessary, target only processes you started or have verified belong to that bootstrap instance. A matching port or working directory alone does not prove ownership.

## Worktree development

- Use pnpm for all package management and scripts.
- `pnpm setup:check` checks prerequisites and provider setup. Run it first when a worktree misbehaves.
- `pnpm bootstrap --detach` starts Next.js, local Convex, and Polar sandbox forwarding in the background, syncing dependencies along the way, and returns once the run has started. Then use `pnpm bootstrap:wait` to block until it is ready. This is the worktree entry point instead of `pnpm dev`. Always start it with `--detach`. Agent harnesses kill background tasks after a time limit, and a plain `pnpm bootstrap` started as one dies with it.
- A detached run keeps going after your turn and session end. On Linux with a systemd user manager it runs in its own scope, outside the one the harness stops when your turn ends, and elsewhere in its own session. Run `pnpm bootstrap:stop` before ending your session, unless the maintainer asked you to keep the stack running or you shared a `pnpm review-link` with them. In that case leave it running and say so in your report. It then stays up only until it has been idle for 2 hours; complete-worktree cleanup stops it earlier, and it stops itself when T3 Code removes the worktree. On ulm, T3 Code also runs `pnpm bootstrap:stop` in the worktree when the thread settles.
- A detached stack stops itself after 2 hours without a request to the app. Page loads, API calls, and E2E or integration runs reset the timer; the stack's own background traffic doesn't, and neither does an open tab that makes no requests. Before you rely on a stack started in an earlier turn, check `pnpm bootstrap:status`. If it stopped, start it again with `pnpm bootstrap --detach` and `pnpm bootstrap:wait`. Status and the log say when a run stopped for being idle, and `bootstrap:status` shows when a running one will.
- When the maintainer invokes the global `/restart-stack` skill, restart the stack, give the URLs, and do nothing else.
- Stacks in parallel worktrees share the machine's CPU and disk. When you start several at once, run large data loads such as imports and seeds one at a time, and start the next when the previous one finishes.
- `pnpm bootstrap` and the heavy test commands (`test:e2e`, `test:e2e:critical`, `test:e2e:affected`, `test:integration`) wait for machine headroom themselves: they start once the one minute load is at most twice the CPU count and 3 GB of memory is available, print why while they wait, and fail after 15 minutes with the load and memory numbers. A detached bootstrap waits in the background with status `starting`, and `bootstrap:status` and `bootstrap:wait` say so. Don't write your own wait loops for this. When one of these commands fails for lack of headroom, tell the maintainer. CI skips the wait; `SKIP_HEADROOM_CHECK=1` skips it when the maintainer asks you to start anyway.
- Before you start a thread that will run a stack or a full test run, check headroom yourself, since the new thread's commands would only queue behind the load: don't start it when the one minute load in `uptime` is above twice `nproc`, or when `free -g` shows under 3 GB available.
- On Linux with a systemd user manager, the heavy test commands and `pnpm build` run in their own systemd scope, bound to yours, so `systemd-oomd` killing them under memory pressure doesn't kill your session too. A run killed that way exits 137 and prints how to check the oomd log.
- Bootstrap uses private Tailscale HTTPS URLs when Tailscale is connected with HTTPS, and loopback URLs otherwise. `--local` forces loopback; `--tailscale` requires Tailscale. The URLs are fixed at startup, so switching modes needs a restart.
- `pnpm bootstrap --detach --production-build` serves a production build (`next build`, then `next start`) instead of `next dev`, as CI's E2E runs do. Pages no longer compile on their first request, so E2E runs are faster, but every code change needs a restart to rebuild. Keep `next dev` for interactive work. `pnpm test:e2e` and its variants run against whichever stack is up and print a note when it is `next dev`.
- `pnpm bootstrap:status` shows the run's state, URLs, and log file; `pnpm bootstrap:stop` stops this worktree's verified bootstrap from any terminal. The log keeps the previous run's output as `bootstrap.log.1` beside it, and the supervisor's own lines carry timestamps. A `stale` status means the supervisor and its watchdog were both killed without the shutdown; `pnpm bootstrap:stop`, or the next `pnpm bootstrap`, reclaims what they left running, and does the same for a `failed` run. A supervisor that ignores `bootstrap:stop`'s SIGINT and SIGTERM gets SIGKILL, and its services are then reclaimed. Service output is also written to the log; read it there for a detached run or when you do not own the terminal.
- Share inspection links with the maintainer only over Tailscale HTTPS, verified to respond first. `pnpm review-link [--plan …] [--path …]` prints a single-use signed-in link for them; never paste it into PRs or issues. Do not share localhost or loopback URLs for maintainer inspection.
- Ports and `WORKTREE_ID` derive from the worktree path and stay stable across restarts. `pnpm bootstrap --print` shows the effective configuration. On a port collision, set `BOOTSTRAP_PORT_BLOCK` in this worktree's `.env.bootstrap.local`.
- Local database state lives in the worktree's gitignored `.convex`; Next.js output lives in `.next`. Restarting bootstrap keeps the database; `pnpm db:reset --yes` clears it while bootstrap is stopped. Each worktree gets its own generated environment files.
- A worktree's `.env.local` sets `CONVEX_DEPLOYMENT` to its anonymous local backend, and the Convex CLI then ignores `--prod` and acts on the local stack. To act on production, pass `--deployment <name>` with the production deployment that `docs/deployment.md` names, and follow `convex-deploy-guard`. Report a production change only after the command's output names that deployment.
- Credentials come from the main checkout's `.env.bootstrap.local` (see the README); worktree files and process variables override them. Do not copy another checkout's environment files.
- Clerk and Polar resources can be shared across worktrees. Use worktree-labeled test resources and separate browser contexts for different users. Shared Polar organizations can deliver events to every listener; `--no-polar` starts the stack without forwarding. `pnpm clerk:sweep` removes this worktree's leftover test users.
- `pnpm test:unit` and `pnpm lint` work without running services. Integration tests, E2E tests, `pnpm inspect`, `pnpm capture`, and `pnpm review-link` use the running bootstrap environment and check that they target this worktree.
- Record persistent commands other than bootstrap and their owning terminals as they start, following [resource tracking and cleanup](.agents/skills/complete-worktree/references/cleanup.md). Bootstrap's own state file is its ownership record.

## Verifying

- Start with the smallest proof that the change works. Run focused tests for the behavior you changed; add a regression test for bugs when practical.
- Test meaningful logic or observable behavior. Avoid tests that only assert layout, copy, props, callback wiring, or mirror the implementation.
- Run `pnpm test:unit` and `pnpm lint` after changes. Lint includes TypeScript checking. Broaden verification when the change or a failure warrants it.
- For backend or browser flows, keep `pnpm bootstrap` running and use the relevant integration tests and E2E specs. `pnpm inspect` supports manual browser verification. These tools target this worktree's generated local configuration.
- Locally, run only the E2E specs you add or change and those that test the code you changed, with `pnpm test:e2e <spec>` or `-g <name>`. The PR's `run-e2e` CI run of the `test:e2e:affected` selection is the E2E gate, so don't run the whole selection locally, and don't rerun E2E locally once the PR exists, because every push starts a new CI run. After merging main, rerun unit tests and lint, not E2E.
- The selection is the `@critical` tests plus the specs that [`tests/e2e/spec-map.json`](tests/e2e/spec-map.json) maps to the files changed since `origin/main`, or the full suite when a shared file changed. `pnpm test:e2e:affected --list` shows it without running anything or needing a stack. Leave the full suite to CI, because every run creates dozens of users on the shared Clerk instance. Give a new spec, or new runtime code outside the mapped paths, a rule in the map, or every change to it runs the full suite in CI.
- The tests tagged `@polar` open real checkouts in the Polar sandbox, which allows the whole organization 100 requests a minute. `pnpm test:e2e:critical`, `pnpm test:e2e:affected` and pull request runs leave them out, the `@critical` ones too, unless the change touches an area that the map marks `polar` or a spec that has them. The Sunday full run, a manual full run and the `run-e2e-full` label run them. Only one run should use the sandbox at a time. Before a local run that includes them, check `gh run list --workflow e2e.yml` and wait for a run in progress to finish.
- Write or change an E2E test as [$write-e2e](.agents/skills/write-e2e/SKILL.md) describes. Specs take users, sign-in, and Convex and Polar access from `tests/e2e/fixtures.mts`, and lint rejects the direct imports.
- Tag an E2E test `@critical` only when its failure would cost money, leak data, lock users out, or break a legal duty. Main runs those tests nightly and the full suite weekly. A `@critical` test that is also `@polar` runs weekly.

## Pull requests

- A maintainer request to implement something (an issue, bug fix, or feature) follows [$implement](.agents/skills/implement/SKILL.md), whether or not they name the skill. Example: `$implement issue #123` or "fix the broken pricing toggle".
- Once the change is implemented and verified, continue into [$complete-worktree](.agents/skills/complete-worktree/SKILL.md) in the same session without asking.
- Hold the merge, not the PR, when the maintainer asked to see the change first or when you need their input: an open question about scope or behavior, a visual or product choice they should judge, or a blocker you cannot resolve. Open the PR and handle CI and review comments while you wait, report what you need, and merge once they confirm. Skip the PR only when the maintainer asked you not to open one.
- Invoking `$complete-worktree` directly requests completion of existing task changes, including from a session that never used `$implement`. Both workflows authorize one PR, review replies and fixes, merge after the skill's verification gates, deletion of the task branch, shutdown of owned services and terminals, and removal of the worktree's build output and temporary files after merge. Stay in the current T3-assigned worktree and don't create another worktree with git. A session in the main checkout starts the task in a new thread instead, as [$implement](.agents/skills/implement/SKILL.md) describes. Reading or editing these skills does not invoke the workflows. Honor explicit maintainer restrictions such as keeping a PR open.
- Questions, research, plans, and reviews are not implementation requests. Never make a PR for them unless the maintainer explicitly asks.
- Conventional commit titles, plain language: `fix(web): correctly handle Polar subscription events`.
- Body: the problem in a sentence or two, then how you fixed it. End with the model and harness that did the work.
- UI changes need before/after images. Motion or timing needs a short video. Capture them with `pnpm capture <path…> --label before|after [--video <seconds>]` and attach them with `gh pr create|edit|comment --attach` (gh 2.99.0+).
- When a shot needs a state that loading the path doesn't give, such as an open menu, a filled form or a request held back with `page.route`, pass `pnpm capture` a steps file with `--steps <file.mjs>` instead of writing your own Playwright script. Keep the file in the scratch directory. Its default export gets the Playwright page and `{ path, viewport }`, and runs after each path loads and before its shot. Add `--viewport` for shots the size of the screen instead of the whole page.

  ```js
  export default async (page) => {
    await page.getByRole("button", { name: "Open profile menu" }).click();
    await page.getByRole("menu").waitFor();
  };
  ```
- Captures show synthetic data. Seed invented users and content, and never capture production, real users' data, or a cloud deployment that holds a copy of either. Take only the shots a reviewer needs to judge the change.
- Upload PR evidence to GitHub. Never commit PR-only screenshots or assets such as `.github/pr-assets/`.
- One request is one PR. Split it only when the maintainer asks.
- Put unfinished features behind a [feature flag](docs/internals/feature-flags.md) so they can merge turned off.
- When babysitting: wait with your harness's PR watch, or `pnpm pr:gate --wait`, which blocks until the verdict is no longer WAITING. Never write a sleep loop around `pnpm pr:gate`. Read its output for checks and comments newer than the last push, verify each review finding against the source, fix real ones, dismiss false positives with a written reason. Stay quiet when nothing is new. Do not wait for or request a review from a bot. Stop when checks are green on the latest commit and no review thread is unresolved.

## Documentation

Most code changes do not need an internal documentation change. Agents can read the code.

- `docs/internals/` is for architectural decisions and their reasons, constraints that span components, and implementation traps that are hard to discover from the source. Before adding a paragraph, ask what a maintainer would get wrong without it. If reading the relevant code answers the question, leave it out.
- Do not document every feature, enumerate fields or methods, narrate control flow, maintain file catalogs, or append PR summaries. Types, tests, and code already record the implementation. The glossary defines shared vocabulary; it is not a feature index.
- Keep a local implementation explanation in a nearby code comment. Use an internal doc when the reasoning crosses boundaries or needs context the code cannot carry well. Link to the relevant source instead of copying it.
- When a documented decision or constraint changes, rewrite or remove the affected text. Do not append another account of the new behavior. A new internal page needs a distinct, durable reason to exist.

## Plans and work artifacts

- Do not commit implementation plans, research notes, or agent scratch files. Keep temporary working material in this worktree's scratch directory, `$(git rev-parse --path-format=absolute --git-path agent-scratch)`. It is outside tracked source, on disk rather than in a memory-backed `/tmp`, and removed with the worktree.

## Taste

- Pages describe what is on the screen; nearby components implement how those parts work. Keep page-specific components in the page's `_components` folder, components shared across pages at their narrowest shared ancestor, and app-wide components in the global `components` folder. Pages own composition and route concerns; components own cohesive behavior and implementation details.
- A new feature with user data follows the [$add-feature](.agents/skills/add-feature/SKILL.md) checklist, using Notes as the reference implementation. The skill also lists the steps to remove Notes.
- Convex functions live in a folder per feature, such as `convex/billing/`, with that feature's helpers and tests beside them. Start a new feature in its own folder even when it is one file. The `convex` root keeps only the files Convex requires there and cross-cutting modules; `convex/lib` holds helpers several features share. A file's path is its functions' API path, and queued scheduled jobs store that path, so moving a function later breaks jobs already scheduled under the old one.
- Write JSX so its structure is easy to scan. Avoid nested ternaries or chains of conditions inside JSX. Extract components around cohesive behavior.
- Client components should call Convex hooks where the data or behavior is needed instead of prop drilling.
- Each component owns its loading state. Keep the page shell visible while its components load independently. Use dynamic skeletons that match the loaded component's dimensions, spacing, fields, controls, and text wrapping at supported screen sizes. Keep skeleton markup close to the component so layout changes update both states together.
- Use existing Shadcn components when available. Install missing components with `pnpm dlx shadcn@latest add <component>` and follow the existing preset, theme tokens, and component patterns.
- `components/ui` exports own their look. Pick a `variant` or `size`; do not restyle one with `className`. If none fits and the look is a generic concept, add a variant to the component; a look that belongs to one feature stays in that feature's own component, not in `components/ui`. Layout classes (width, flex, margin, position) belong on the parent. `shadcn/no-restyle` fails lint on violations.
- Inferred types over annotations. `any` is the enemy.
- Comments describe how a thing is used, and move when the code moves. To be used mostly to describe functions, not to annotate every line of behavior.
- Our users notice a dropped frame, a lying spinner, and a stale label. No continuously repainting animations; they peg the GPU on high-refresh displays.
- Make action progress clear where the action happens, for as long as it is pending. Keep the layout stable and prevent duplicate submissions. Let the resulting UI communicate success; add feedback only when it provides useful information.
- Make errors easy to notice and understand. Choose feedback that fits the error’s context and duration, keeping ongoing failures visible near the affected content until resolved. Avoid repeated notifications for the same failure.
- If a rule here fights the task in front of you, say so loudly and get a human sign-off before breaking it.

For examples of page composition, component-owned skeletons, and action versus job errors, see the [account page](app/(protected)/account/page.tsx). Apply the rules above to new features, using these examples to understand the intended structure and state placement.

## Additional tips

- Automated browser tests and capturing required PR evidence are part of verification. Interactive browser or computer use requires the maintainer's explicit request or agreement.
- Security is important, but should not be over-indexed on.
- Treat users' personal data like secrets. Never print, copy, commit or capture emails, names or other personal fields from production or a cloud deployment. Report ids and counts instead.
- Moving an existing app, with its data, users and paying customers, onto this template follows [$migrate-app](.agents/skills/migrate-app/SKILL.md).
- When working on Convex code, **always read `convex/_generated/ai/guidelines.md` first** for important guidelines on how to correctly use Convex APIs and patterns. The file contains rules that override what you may have learned about Convex from training data.
- Bringing new template commits into an app built on this template follows [$sync-template](.agents/skills/sync-template/SKILL.md). An app fix that belongs in the template goes to the template as its own PR.
