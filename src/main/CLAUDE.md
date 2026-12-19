# Main process

- **IPC goes through `shared/ipc/contracts`: declare the channel first.** A call from the renderer is one entry in its domain's contract object (`src/shared/ipc/contracts/<domain>.ts`), keyed by the channel: `invoke([schemas], returns<Data>())` for one it awaits, `send([schemas])` for one it fires. The arguments are zod schemas, one per argument (a new channel takes one `z.object`; an entity input is `z.ZodType<Named, Named>`); the answer is a type only, as main is the trusted side. Then the domain's handler module (`ipc/<domain>Ipc.ts`) registers the whole contract with one `implement(<domain>Contract, { '<domain>:<name>': (event, ...args) => data })`, which parses the arguments before the handler runs; a channel with no handler, or a handler with no channel, fails to compile. A new domain's module is registered by calling its `register<Domain>Ipc()` from `registerAllIpc` (`ipc/index.ts`). The preload needs nothing: it passes any `domain:name` to `invoke`/`send`. Every invoke channel answers an `IpcResponse` (`shared/ipcResponse.ts`): the handler returns its data and throws an `IpcError` for a known refusal (`returns<Data, IpcFailure<'CODE', …>>()` names a coded one), and `implement` turns every throw into the failure. A new domain's contract is spread into `contract` (`contracts/index.ts`) and gets a name in `DOMAINS`. An event to the renderer goes in `MainEvents` (`src/shared/ipc/events.ts`) and the preload's `STATIC_EVENTS`, and main sends it with `broadcast` or `sendTo` (`utils/broadcast.ts`), never `webContents.send`. App-wide state goes out with `broadcast`; `sendTo` is for a stream one window owns (a PTY's data and exit, a watch, its LSP). No service holds a window or its `WebContents` (a PTY record's owner aside): it asks `utils/appWindow.ts` at the moment it needs one (`mainWindow`, `bringToFront`, `notifyDesktop`), as a window reopened from the Dock is a new one.
- **Channel names**: `domain:name`, two camelCase segments; the only third segment is a per-id stream (`pty:data:<id>`). The domain is the noun the renderer sees, one of `DOMAINS` in `ipc/__tests__/channels.contract.test.ts`; a channel's domain is also its contract file (`shared/ipc/contracts/<domain>.ts`) and its handler module (`ipc/<domain>Ipc.ts`). An invoke is a verb phrase, or a bare noun for a plain read (`project:list`). An event that says "re-read" ends in `Changed` and carries an object; one that carries the state is the state's noun (`pty:activity`, `usage:limit`), and if it carries the whole state it goes in `SNAPSHOT_EVENTS` (`shared/ipc/events.ts`), which the renderer reads first through `snapshot()`. No name is both an invoke and a send, and there are no channel constants: the typed literal is the name. The test enforces that main registers exactly the contract's channels, the name shape, the domain list, the file and module match, no event sharing a name with an invoke or send, no invoke named as a send, and, through the type-check, an object payload on every `Changed` event.
- **Task sessions** run under Claude Code's supervisor (`claude --bg`); Dash only attaches. A session runs in a pre-spawned process, so the launch command's env never reaches it: anything it needs goes in the task's settings file (`services/session/taskSettings.ts`, rewritten every start, re-read on respawn). A task's sessions are the ones recorded for it in `task_sessions`, with each one's transcript path as its hooks last named it: token totals, a task's transcript and the session it resumes come from there (`services/claude/taskTranscripts.ts`), never from what its folder holds, which can be another task's sessions or the person's own.
- **Hooks** (`services/claude/taskHooks.ts`): a task's hooks and statusLine are in its own settings file with its id written in, so only the session Dash started for it runs them, wherever that session goes; never route a hook by a folder, and Dash writes nothing into a folder's `.claude/settings.local.json` (`legacyFolderHooks.ts` only takes out what an earlier Dash left there). Claude Code reads the settings file as a job starts, not while a session runs: a change a running session must take bumps `TASK_SETTINGS_GENERATION` (`services/session/taskSettings.ts`), and `SessionRollover` restarts each older job in place (`claude respawn`) the first time it is between turns, never during one. An unknown hook key makes Claude Code drop the whole file (the session's env and dashctl access too), so gate any event newer than `MIN_CLAUDE_VERSION` with `isClaudeVersionAtLeast`.
- **Control API** (`control/`): `scope.ts` is the only gate for who sees what; don't scope-check in handlers. Task lifecycle (create/archive/restore/delete, project delete) goes through `TaskService`.
- **Claude Code contract** (`claudeContract/`): every place Dash reads Claude Code (a hook payload, the statusLine, CLI output or exit codes, its internal files) has a schema there and reports drift through `reportFindings`/`reportDrift`; a new integration gets both. Validation only watches: on a mismatch Dash does what it did, plus a report, and it never throws into the hook path. Facts about Claude Code come from the current docs (code.claude.com/docs) and a live payload log, not memory. Drift is logged to `<userData>/claude-drift.jsonl` (`Dash-dev/` for a dev run; one record per version, source, kind and path, with first/last seen and a count; rotated to `claude-drift.1.jsonl`), printed once per run as `[claude-drift]` on stderr, and sent to PostHog once per key as `claude_contract_drift`. Usage-limit evidence goes beside it: every StopFailure and `quota_*` Notification payload, paths and session ids dropped, home folder as `~`, strings capped, with the task's last `rate_limits`, one line each in `<userData>/claude-limits.jsonl` (rotated at 128 KB to `claude-limits.1.jsonl`; `services/usage/limitEventLog.ts`); local only. A dev run (never a packaged one) also writes `<userData>/memory-log.jsonl` (`utils/devMemoryLog.ts`, rotated at 2 MB): a sample a minute (`services/health/memoryRecord.ts`, with the renderer's report, asked for at sample time: `devMemory:requestReport`, answered on `devMemory:report`) and an event line wherever memory can move (`devMemoryLog.event`, the renderer's `devMemoryEvent`); `pnpm memlog` summarises it.

## Packages

Outside `services/`:

- `main.ts`: the composition root. It sets the ports a lower package calls upward through. `entry.ts`, `boot.ts`, `window.ts` and `preload.ts` sit beside it.
- `utils/`: helpers that know no service. It has no index: import each file by its path.
- `db/`: the SQLite database.
- `claudeContract/`: the schemas for what Dash reads from Claude Code.
- `lsp/`: the language servers.
- `wizard/`: the setup wizards.
- `control/`: the control API (`dashctl`).
- `ipc/`: the IPC handlers, one `<domain>Ipc.ts` per domain.

Every folder here but `utils/`, and each service package, is imported through its `index.ts`.

The 17 service packages (`services/<pkg>/`):

- `telemetry`: PostHog events, the global error handlers, the usage ledger.
- `appUpdate`: Dash's own auto-update.
- `git`: the git CLI, file and working-tree watchers, blame, commit history, repo listings, git presence.
- `projects`: project scaffolding, workspace config, project events and git watches.
- `forge`: the GitHub and Azure DevOps clients, their connections, CI and PR mapping.
- `comments`: diff comments (the repo and its change events).
- `ports`: per-workspace ports config, the service runner, port liveness.
- `review`: PR review (loading, review mode, viewed files, summaries, CI reports).
- `claude`: the Claude CLI and its detection, the hook server and hook settings, token stats, context usage, scratchpad, slash commands.
- `memory`: Claude's memory files, their watches and badges.
- `editor`: resolving editor paths inside a task's folder, the editor's file reads and saves, preview images.
- `session`: every PTY Dash runs (`ptyRegistry`: agent attach clients, shells, services, New Project generators), task sessions under the supervisor (`taskSessionService`), activity, terminal snapshots, drawer tabs, task settings.
- `worktree`: a task's git worktree.
- `usage`: usage limits and the limit event log.
- `health`: system health (process tree, machine memory).
- `claude/update`: updating Claude Code.
- `tasks`: `TaskService` (the task lifecycle), task events, notices and focus.

A module's shape follows whether it owns state with a lifecycle (timers, watchers, sockets, caches that need a dispose). Yes: a class in a PascalCase.ts file, with the app's instance exported in camelCase (`supervisorService`); export the class itself only if something else constructs it; its dependencies come through the constructor or a port. No: plain exported functions in a camelCase.ts file named for its noun; each function name carries the noun, so importers never rename on import. No new all-static classes. So a PascalCase file name means a class, camelCase means functions, and `*Service` means a stateful singleton. The existing static classes convert only when they're next reworked.

A package imports only the index of one in a lower tier; the tiers are `SERVICE_TIERS` in `scripts/guard/layers.cjs`. A call to a higher package, or into `lsp`, `wizard` or `control`, goes through a port that `main.ts` sets (`setTaskLifecyclePort`, for one).
