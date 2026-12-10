# Track and clean up task resources

Read this before starting persistent commands and again when completing a worktree. Cleanup covers the bootstrap stack (Next.js, local Convex and its watcher, Polar forwarding, and Tailscale proxies it created), test watchers, inspection/browser sessions, and other task-owned background commands and terminals, including those from earlier sessions.

## Bootstrap owns its own record

`pnpm bootstrap` writes this worktree's ownership record to `$(git rev-parse --path-format=absolute --git-path bootstrap-state.json)`: supervisor PID and start time, status, mode, ports, URLs, service process groups with their members' start times, created and preserved Tailscale routes, the run's ID, the systemd scope of a detached run, and the log path (`--git-path bootstrap.log`, with the previous run's log beside it as `bootstrap.log.1`). It lives in the worktree's Git admin directory, outside tracked source, and survives the session.

Agents start bootstrap with `pnpm bootstrap --detach`. The supervisor then runs in its own session, outside any terminal or harness task. On Linux it also runs in its own systemd user scope, which the launch message names, so a harness that stops the agent turn's scope does not stop it. Ending the turn or the session leaves the stack running. It stops on `pnpm bootstrap:stop`, when a service fails, after 2 hours without a request to the app, or when T3 Code removes the worktree: the supervisor checks every few seconds that the worktree and its Git admin directory exist, and shuts its stack down when either is gone. Each run also has a watchdog process that stops the services and routes when the supervisor dies without its shutdown.

- `pnpm bootstrap:status` shows status, URLs, mode, PID, and log path; `--json` for scripts. A recorded PID that is gone or has a different start time is reported as `stale`: the supervisor was killed without its own shutdown.
- `pnpm bootstrap:wait [--timeout <seconds>]` exits 0 once ready and prints the log tail on failure. The timeout defaults to 600 seconds, and a failed run returns at once. Use it after `pnpm bootstrap --detach`. While the machine lacks headroom, a starting run waits before it starts its services, and status and wait say so.
- `pnpm bootstrap:stop [--timeout <seconds>]` rechecks PID and start time, sends SIGINT to the supervisor only, then waits for exit and for this worktree's ports to be free. If it does not exit, it sends SIGTERM to the same verified supervisor once, and then SIGKILL, after which the run is reclaimed as below. Bootstrap's own shutdown stops Convex, Next, and Polar and removes only Tailscale routes that run created. On Linux it then stops every process that carries the run's random `BOOTSTRAP_RUN_ID` in its environment, and a detached run also stops anything else left in its own systemd scope, whose cgroup holds only that run's processes. For a `stale` or `failed` run it reclaims instead: it signals only recorded process groups that still contain a recorded member with its recorded start time, stops the processes carrying its recorded run ID and what remains in a recorded scope, and removes recorded routes that still point only to their original target with no listener. The next `pnpm bootstrap` in the worktree does the same before starting. If a group survives or a route's target still has a listener, the status stays as it was and the command reports what remains. A reclaimed `failed` run shows `stopped` and keeps its error.
- Removing a worktree removes its state file, so nothing can reclaim Tailscale routes a run left behind there. `pnpm setup:check` warns about routes in bootstrap's port range that proxy to a loopback port where nothing listens, with the `tailscale serve --https=<port> off` command for each. A stack still starting in another checkout has routes before its services listen, so check before removing one.

Do not copy bootstrap PIDs into another inventory. If `bootstrap:stop` reports a failure, read the log and the reported survivors; do not signal anything it did not verify.

## Record other task resources

Keep a small inventory for everything bootstrap does not own, at:

```bash
git rev-parse --path-format=absolute --git-path agent-session-resources.md
```

Record separately started commands (test watchers, extra servers), their owning terminal or tool session ID, sanitized launch command, and PID with start time; task-opened browser or inspection sessions and terminal panels; and before deleting a merged branch, the PR URL, confirmed merged head, merge commit, and branch/remote so interrupted cleanup can resume. Never record credentials, environment dumps, or commands containing secrets. Preserve entries from earlier sessions.

In a fresh session, check each recorded PID against its start time; PIDs are reused. A command name, path, port, or working directory alone is not proof of ownership. Discover candidates with read-only inspection and never turn search matches into kill targets. If ownership cannot be established, leave the resource untouched and report the blocker.

## Stop services

1. Finish checks and evidence capture.
2. Run `pnpm bootstrap:stop`. It works from any session, including for a detached run an earlier session started. It is equivalent to Ctrl+C in a foreground run's terminal, and it reclaims a `stale` or `failed` run. Confirm it reports the stack stopped and ports free; `pnpm bootstrap:status` should then show `stopped`.
3. Stop other task commands through their owning terminals or verified supervisors and wait for exit. For a manual fallback, establish the exact descendants belonging to that launch, recheck identity, and terminate gracefully before escalating only verified survivors after a bounded wait.
4. Never use `pkill`/`killall`, kill-by-search pipelines, port-based killing, or Tailscale-wide resets. Do not signal the agent/harness or unrelated/shared services. An occupied port held by an unrelated process is not permission to stop it.

## End a session

Before ending any session that started or used this worktree's bootstrap, run `pnpm bootstrap:stop` and confirm it reports the stack stopped. Leave the stack running only when the maintainer asked you to keep it running or you shared a `pnpm review-link` with them, since the link needs the running stack, and say so in your report. A stack left running keeps its services and Tailscale routes until it has been idle for 2 hours, complete-worktree cleanup runs `pnpm bootstrap:stop`, or the worktree is removed.

## Close sessions and terminals

- Stop task-owned recordings and close task-opened inspection/browser sessions when the available tool supports closure. Preserve sessions or tabs owned by the maintainer or another task.
- Distinguish command execution sessions from visible terminal panels. Codex's `exec_command` and `write_stdin` control commands; a returned session ID does not establish that a T3 terminal panel was opened. Verify command exit and owned descendants separately from panel closure.
- End task-owned idle shell processes as well as service commands. After their processes exit, close panels actually opened for this task when a terminal/harness close operation is exposed, and verify closure with a list/status operation when available. Sending `exit` can end an owned shell but does not prove its panel closed.
- If no panel-close API is exposed, panel closure is unsupported UI cleanup, not a resource-shutdown blocker. Do not invent a tool, infer surviving processes or panels from missing controls, or retain the inventory solely for panel closure. In the completion report, mention panel closure only for panels actually opened for the task, distinguishing closure from unsupported UI cleanup; do not add a generic terminal-panel warning.
- A new session may lack an earlier session's terminal handles. Use available session controls or the verified supervisor fallback above to stop live resources. Retain the inventory if their shutdown cannot be verified, even when panel controls are unavailable.
- Do not terminate the current agent/harness to close its own execution channel. Finish the final report normally and let the harness release that channel.

## Remove task files after merge

Only after the PR is confirmed merged and `pnpm bootstrap:status` shows `stopped` or `absent`, remove files that only this task used. They regenerate when needed and otherwise stay until T3 Code removes the worktree:

- `.next` in this worktree: Next.js build output, often gigabytes.
- The scratch directory, `$(git rev-parse --path-format=absolute --git-path agent-scratch)`.
- This worktree's PR evidence, `$TMPDIR/pr-evidence/<worktreeId>` (the ID is in `pnpm bootstrap:status`), once it is uploaded to the PR.

Remove these exact paths only, never by pattern. Keep them while the merge is held or blocked.

Print the scratch and evidence paths first, with `git rev-parse` and `pnpm bootstrap:status` on their own, then pass the printed absolute paths to `rm`. Claude Code asks the maintainer to approve an `rm` whose target is command output, such as `rm -rf "$(git rev-parse --path-format=absolute --git-path agent-scratch)"`, or a variable set from command output in the same command, even in bypass mode.

Continue cleaning independently verified resources if another item fails. Clean Git status does not require removing ignored `.convex`, generated environment files, or the bootstrap state and log. Preserve the worktree directory and database. Delete the inventory after its items are verified complete; on a blocker, mark completed items and keep the unresolved ones.
