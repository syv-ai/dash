# Telemetry

The source of truth for what Dash sends to PostHog. Change this file in the same commit as any event.

## Rules

- **One client, in main.** `telemetryService` (`TelemetryService.ts`, posthog-node) owns the PostHog client, the opt-out and the once-a-day count. The renderer only forwards events through `telemetry:capture` (`track`, `src/renderer/platform/telemetry.ts`), and main takes only those of `RENDERER_EVENTS` (`src/shared/telemetryEvents.ts`).
- **Shape and counts, never content.** No prompts, code, file names, paths, branch or repo names, tool input, error text from Claude Code. Durations are coarse buckets. No event carries free text: an error's message never leaves the process (see Errors).
- **One schema per event.** `EVENTS` (`telemetryEvent.ts`, `RENDERER_EVENTS` among them) holds each event with all it may carry. The type-check holds a capture call to it, and `capture` checks it again at run time. An event off its schema (a wrong value, a property missing or unknown) isn't sent: it is a fault of Dash's, reported under the event's name and logged with which property was off, never its value. `before_send` lets out no property the event's schema doesn't have.
- **No free text.** A property is an enum, a boolean, a number or a bucket. What no list can hold has the shape its real values do: Dash's, Claude Code's and gh's versions (numbers, and `alpha`, `beta` or `rc`), the date, an updater error's code (capitals). One stays open: a drift's `field_path` can hold the name of a field Claude Code adds, which is its word and no list of Dash's. A name only a higher module can list (an IPC channel, a control API command, a language server) is one that module has registered (`registerNames`).
- **Once a day.** `DAILY` (`telemetryEvent.ts`) names the events sent at most once a UTC day, and the properties that tell one from another. `capture` keeps what it sent today in `telemetry.json` (`sentToday`), over restarts, by the event's name and those properties' values: enum members and registered names, nothing else.
- **Opt-out wins.** Settings → Telemetry → "Send anonymous usage data" (`telemetry.json` in userData) and `TELEMETRY_ENABLED=false` turn everything off.
- **Nothing from dev or tests.** An unpackaged run sends nothing whatever its `telemetry.json` says. To try telemetry out in one, run a server of your own and name it: `TELEMETRY_ENABLED=true TELEMETRY_HOST=http://127.0.0.1:<port>`. The run sends to that host only, and nothing without one, so no dev run reaches the real project by mistake. The packaged app ignores `TELEMETRY_HOST`. Tests mock `posthog-node`.
- **Names.** `object_action`, lower snake case, past tense (`task_created`, `turn_completed`). A few older names predate the rule and stay for continuity (`app_started`, `daily_active_user`, `terminal_started`).
- **Anonymous.** `distinct_id` is a random UUID made on first run (`telemetry.json` `instanceId`); no identify, no person properties. posthog-node disables GeoIP by default.

## Properties on every event

| Property         | Meaning                                       |
| ---------------- | --------------------------------------------- |
| `app_version`    | Dash version                                  |
| `platform`       | `darwin`, `linux`, `win32`                    |
| `arch`           | `arm64`, `x64`                                |
| `is_dev`         | launched with `--dev` (never sent to PostHog) |
| `claude_version` | installed Claude Code, `M.m.p`, or `unknown`  |

## Events

### App

| Event               | When                                                                  | Properties                                                                     |
| ------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `app_started`       | launch, as the first window is ready to show                          | `boot_duration_bucket`                                                         |
| `app_session`       | quit                                                                  | `session_duration_ms`                                                          |
| `app_closed`        | quit                                                                  |                                                                                |
| `daily_active_user` | first launch of a day, then checked hourly                            | `date`, `active_minutes_bucket`                                                |
| `usage_snapshot`    | at most once a day, a few minutes after launch or on the hourly check | `project_count`, `open_task_count`, `live_session_count`, `peak_busy_sessions` |

`boot_duration_bucket` is the time from process start to the first window ready to show (`lt_500ms`, `500ms_1s`, `1s_2s`, `2s_5s`, `gt_5s`). `app_started` waits for that window, so a launch that fails before it sends none.

`session_duration_ms` is the whole run from 0.41.0 (2026-12-25). Every release before it cut the number at 1,000,000 ms (16.7 minutes), so older readings of a longer run are too low: read the "Time Dash stays open" tile from that version on.

`active_minutes_bucket` is the minutes a Dash window had focus on the last closed day (`0`, `lt_15m`, `15m_1h`, `1h_2h`, `2h_4h`, `4h_8h`, `gt_8h`), absent on an install's first day. Main counts them a minute at a time into `telemetry.json` (`UsageLedger`), so a day that ends in a crash still counts; `app_session` stays as it was and fires only on a clean quit.

`usage_snapshot` measures parallel work: open projects, open tasks in them, live sessions (any not asleep) now, and `peak_busy_sessions`, the most sessions working at once on the last closed day (absent on the first day). All four are count buckets: `0`, `1`, `2_3`, `4_5`, `6_10`, `11_20`, `21_50`, `gt_50`.

### Dash updates and setup

| Event                   | When                                                                     | Properties                                                                                        |
| ----------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `app_update_available`  | electron-updater finds a newer Dash, once per version per run            | `from_version`, `to_version`                                                                      |
| `app_update_downloaded` | it is downloaded (installs on quit), once per version per run            | `from_version`, `to_version`                                                                      |
| `app_update_installed`  | the first launch on another version than the last launch (`lastVersion`) | `from_version`, `to_version`                                                                      |
| `app_update_failed`     | a check, download or install fails, once per stage and code per run      | `stage` (`check`, `download`, `install`), `error_code`, `from_version`, `to_version` (when known) |
| `claude_cli_missing`    | the `claude --version` probe finds no Claude Code CLI, once per run      |                                                                                                   |

`error_code` is electron-updater's or Node's code (`ERR_UPDATER_…`, `ENOTFOUND`) when identifier-shaped, else Chromium's network error named in the message (`net::ERR_INTERNET_DISCONNECTED`), else `unknown`; never the message itself. `app_update_installed` counts any version change, a manual install included. Claude Code authentication failures are `turn_failed` with `error_type = authentication_failed` (StopFailure is the only place Dash sees them), so there is no separate event; `platform` is on every event.

### Projects and tasks

| Event                                                                      | When                                | Properties                                                                                                                                            |
| -------------------------------------------------------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `project_added`                                                            | a project is added                  | `source` (`ui`, `api`)                                                                                                                                |
| `project_archived` / `_restored` / `_deleted`                              | lifecycle                           |                                                                                                                                                       |
| `task_created`                                                             | a task is created                   | `kind`, `source` (`ui`, `api`, `builtin`: Dash's orchestrator, once per data folder), `from_issue` (it has a linked issue or work item as it is made) |
| `task_archived` / `_restored` / `_deleted`                                 | lifecycle                           |                                                                                                                                                       |
| `worktree_created`, `worktree_created_existing_branch`, `worktree_removed` | git worktree lifecycle              |                                                                                                                                                       |
| `session_adopted`                                                          | a supervisor session becomes a task |                                                                                                                                                       |

### Sessions and turns

| Event                     | When                                                                                                                                               | Properties                                                                     |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `session_started`         | a task's Claude Code session is dispatched (`claude --bg`)                                                                                         | `resumed`, `model` (alias), `permission_mode`, `extra_flags`, `effort`         |
| `session_woken`           | a sleeping session is respawned                                                                                                                    |                                                                                |
| `session_reloaded`        | a running session is respawned in place to take a newer settings file                                                                              |                                                                                |
| `session_slept`           | a session is stopped (sleep)                                                                                                                       | `reason` (`manual`, `auto_sleep`, `task_archived`, `project_archived`, `quit`) |
| `session_restarted`       | a session is re-dispatched (env change, update restart)                                                                                            |                                                                                |
| `terminal_started`        | a task pane attaches to its session                                                                                                                |                                                                                |
| `scratchpad_carried`      | the scratch files a restart set aside are put in the job that follows, or a start tries it again                                                   | `outcome` (`kept`, `waited`, `lost`)                                           |
| `remote_control_restored` | a session started, woken or reloaded with remote control on has settled whether it is linked, once per start; a loss once until it is linked again | `outcome` (`reconnected`, `off_by_person`, `lost`)                             |
| `turn_completed`          | a turn ends (busy → idle/stopped), from ActivityMonitor                                                                                            | `duration_bucket`, `interrupted`, `tool_call_bucket`, `subagent_used`          |
| `turn_failed`             | a turn ends in an error                                                                                                                            | `error_type` (StopFailure's `error`, or `supervisor`)                          |
| `wait_ended`              | a wait on the user (permission, question, elicitation) ends                                                                                        | `duration_bucket`, `kind`                                                      |
| `first_turn_started`      | a task created this run starts its first turn                                                                                                      | `duration_bucket` (since the task was created)                                 |

`duration_bucket` is one of `lt_10s`, `10s_1m`, `1m_5m`, `5m_15m`, `15m_1h`, `gt_1h`.

- `wait_ended.kind` is what opened the wait: `permission` (PermissionRequest, or the `permission_prompt` notification), `question` (AskUserQuestion), `elicitation` (an MCP Elicitation, or its dialog notifications), `quota` (`quota_auto_resume_stale`), or `unknown` (the supervisor listing reported the wait with no hook).
- `turn_completed.tool_call_bucket` counts every PreToolUse in the turn, the main agent's and its subagents' (count buckets as above); `subagent_used` is true when a SubagentStart came in it.
- `session_slept.reason`: `manual` (Put to sleep, Sleep idle tasks), `auto_sleep` (Settings → System health → Sleep idle sessions), `task_archived`, `project_archived` (each live session in it), `quit` (with "Stop sessions on quit" on). Claude Code's own idle stop isn't Dash's to see.
- `session_started.effort`: the task's effort (`low`, `medium`, `high`, `xhigh`, `max`, `ultracode`), else Settings → Claude's default effort, else `default`.
- `session_started.extra_flags`: the flag names in the task's Extra arguments, sorted and comma-joined (`--add-dir,--chrome`), `''` for none. Only names Dash knows (`shared/extraArgs.ts`); any other is `other`. Never their values: those can be paths or prompts.
- `scratchpad_carried` answers whether the carry-over holds, on Windows first. `kept`: all the files are in the new job. `waited`: some couldn't be moved and wait for the task's next start; counted once a run until they arrive or another restart sets more aside. `lost`: files this run set aside are no longer there to give back. A set-aside that fails refuses the restart, so there is no carry-over to count: that is an error report.
- `remote_control_restored` answers whether remote control survives a restart. `reconnected`: the new process is linked. `off_by_person`: the person turned it off meanwhile. `lost`: the process said it failed, never connected in its first minute, or lost the link with no word why (`judgeRemoteControl`). A task that had lost it before the start and still has no link isn't counted again. A loss Dash was closed on before it settled, within that first minute, isn't counted at all: the next Dash finds it lost already.
- `terminal_started` lost its `source` (always `direct`): main can't tell a first open from a re-attach or a restore.

### Review and editor

| Event                     | When                                                                   | Properties                                   |
| ------------------------- | ---------------------------------------------------------------------- | -------------------------------------------- |
| `review_mode_entered`     | a task enters PR review mode                                           | `provider`                                   |
| `review_mode_exited`      | it leaves review mode                                                  |                                              |
| `pr_review_submitted`     | a review is submitted to the forge                                     | `provider`, `verdict`, `comment_count`, `ok` |
| `file_opened`             | a file opens in the editor (renderer)                                  |                                              |
| `review_comments_offered` | the "new review comments" toast offers a task's PR comments (renderer) | `count`                                      |
| `review_comments_sent`    | that toast's "Send to task" is used (renderer)                         | `count`                                      |

`count` is how many new comments the toast announced, as a count bucket (`usage_snapshot`'s). Never the comments, their authors, or the PR.

### Task outcomes

| Event           | When                                                                          | Properties                   |
| --------------- | ----------------------------------------------------------------------------- | ---------------------------- |
| `pr_opened`     | a PR new to a task's branch shows up in Dash's PR polling (renderer)          | `provider` (`github`, `ado`) |
| `branch_merged` | a PR from a task's branch that Dash saw in another state is merged (renderer) | `provider`                   |

Dash doesn't open PRs itself (the agent or the user does, with `gh` or on the forge), so both come from the polling behind the PR badge (`prOutcomes`, last states kept per task branch in localStorage). A branch listed for the first time says nothing, so PRs older than Dash's first look, or on a branch a task switched to (review mode), don't count. A PR opened and merged between two looks counts as both. A merge Dash can't see through a PR (a local merge, a push to main) isn't counted; there is no `via`, since a PR is the only way it is seen.

### Feature use

| Event                     | When                                                                                                                                                        | Properties                                                                                                                       |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `project_switched`        | the active project changes to another one (renderer)                                                                                                        |                                                                                                                                  |
| `sidebar_mode_changed`    | the task sidebar settles (1 s) in another state (renderer)                                                                                                  | `mode` (`rail`, `narrow`, `expanded`)                                                                                            |
| `terminal_drawer_opened`  | the task sidebar's terminal drawer opens (renderer)                                                                                                         |                                                                                                                                  |
| `task_finder_opened`      | the task finder (⌘K) opens (renderer)                                                                                                                       |                                                                                                                                  |
| `sidebar_tab_shown`       | a task sidebar tab has been on show for a second with the window in front, normal mode's alone, once per tab a day (renderer)                               | `tab` (`files`, `history`, `agent`, `issues`, `prs`)                                                                             |
| `sidebar_tab_hidden`      | the person hides a tab: in a task's Details, a project's settings (as they are saved) or Settings (renderer)                                                | `tab` (never `files`), `level` (`task`, `project`, `app`)                                                                        |
| `memory_opened`           | the Memory view opens in a task's Agent tab or on the project's page, or a project row's "new memories" count is clicked, once per surface a day (renderer) | `surface` (`task`, `project`, `new_button`)                                                                                      |
| `auto_compact_window_set` | Project settings → Just for you saves a changed auto-compact window; not one `dashctl` sets                                                                 | `window_bucket` (`cleared`, `100k_200k`, `gt_200k`)                                                                              |
| `dashctl_called`          | a control API call to a capability the caller may use, once per command and caller a day                                                                    | `command` (the capability, `tasks.create`), `source` (`task`, `orchestrator`)                                                    |
| `dashctl_failed`          | a control API call gets no result, once per command and kind of answer a day                                                                                | `command` (the capability, or `unknown`), `status` (`usage`, `refused`, `not_found`, `error`), `source` (`task`, `orchestrator`) |
| `lsp_failed`              | a language server gives up after its restarts                                                                                                               | `language_id` (`typescript`, `python`, `go`, `rust`)                                                                             |

`dashctl_called` goes at most once a day per command and caller kind: agents call some commands in loops, so every call would be volume, not signal. Its `command` is a registered capability name; an unknown name is refused before it is counted. `sidebar_mode_changed` waits for the state to hold a second, so a pass through narrow on the way to expanded isn't counted. The first four renderer events here (`project_switched` to `task_finder_opened`) reach PostHog from 0.29.0; before it, main's renderer list left them out.

What they are to answer:

- `sidebar_tab_shown`: which tabs earn a place by default, Issues first. Files is where a task's sidebar opens, so its number is near the days with a task open; the others are picked, or shown by an ask such as "Memories". A tab still on show on a new UTC day counts again, once the window is in front. A tab gone past in less than a second isn't counted, nor one while the sidebar rests on its rail.
- `sidebar_tab_hidden`: whether a tab should start hidden.
- `task_created.from_issue`: whether to polish the way from an issue to a task, or New task alone.
- `memory_opened`: whether the project page's Memory view and the "new memories" count are used at all. A click on the count also opens one of the two views, which counts too.
- `auto_compact_window_set`: whether to keep the setting per project, and what its default should be. Claude Code takes no window under 100k tokens.
- `dashctl_failed`: which commands agents get wrong, so the help text or the skill is fixed. `usage` is a wrong flag, argument or input; `not_found` a command (`unknown`), task or project that isn't there; `refused` any other answer without a result (a command that isn't this caller's, a state in the way, a forge or tool that said no); `error` a call that failed for a reason Dash has no answer for: an error report too when that is a fault, and not when it is an expected error (a program that failed, a file that isn't there). `source` is the first caller's of the day. Asking for help isn't counted, nor a call refused before its command was read (a bad token, orchestrator access off).

Not added: onboarding steps (Dash has no onboarding flow; the new-project wizard is one step), edits of a memory, which issue filters are used, clicks on an issue, the order of tabs, `dashctl` arguments, services (ports) runs, how long remote control stays on.

### System health

| Event                  | When                                                                                                                                                                           | Properties                                                                                                                                                                                                                                 |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `memory_warning_shown` | Dash's memory (its processes plus every task session's process tree) crosses the user's threshold, or macOS reports memory pressure; once per crossing (`SystemHealthService`) | `reason` (`threshold`, `pressure`), `memory_bucket` (`lt_2gb`, `2_4gb`, `4_8gb`, `8_16gb`, `16_32gb`, `gt_32gb`), `memory_metric` (`footprint` macOS, `rss` Linux or a failed footprint read, `working_set` Windows), `live_session_count` |
| `memory_warning_acted` | the warning's "Sleep idle tasks", or a row's "Put to sleep" in the health popover, is picked (renderer)                                                                        | `source` (`warning`, `health_row`), `task_count` (tasks put to sleep, a count bucket; `1` from a row)                                                                                                                                      |
| `left_processes_found` | the first sample of a day that shows a process a task left running on its own (`SystemHealthService`)                                                                          | `count` (processes) and `tasks` (count buckets), `oldest` (`lt_1h`, `1h_4h`, `4h_1d`, `1d_7d`, `gt_7d`)                                                                                                                                    |

`left_processes_found` counts what a person is shown of the processes that run on their own: ten minutes old, with no session above them, whatever the task (running, asleep, archived or deleted). A day without one sends nothing.

Before 0.29.0, `memory_warning_acted` has no `source` (treat a missing one as `warning`) and its `task_count` is a raw number, not a bucket.

Memory was RSS until 2026-11-28; since then macOS counts the physical footprint (Activity Monitor's Memory), which reads about 0.65 of RSS, and the default threshold went from 8 to 6 GB. Events from before carry no `memory_metric`: treat them as `rss`, and expect `memory_bucket` to shift down a bucket for the same load.

### Claude Code

| Event                             | When                                                                                            | Properties                                                       |
| --------------------------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `claude_update_detected`          | an installed Claude Code that live sessions don't run, once per version per run                 | `outdated_count`                                                 |
| `claude_update_restart_requested` | the user picks a restart in the update dialog                                                   | `mode` (`now`, `whenDone`), `outdated_count`                     |
| `claude_contract_drift`           | Claude Code sends something Dash doesn't expect, once per key ever (`src/main/claudeContract/`) | `claude_version` (the session's), `source`, `kind`, `field_path` |

`field_path` names only fields Dash's schema has or Claude Code added; a key that is data (a plugin, a folder) is `*`. The unknown value itself is never sent, as it can be a word the person wrote (a memory's `type`) or their company's (a model behind a gateway); it is in Dash's own log, `claude-drift.jsonl`.

### Errors

| Event                 | When                                                                                                                 | Properties                                                                          |
| --------------------- | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `$exception`          | PostHog error tracking, via `telemetryService.captureException` (a caught fault, an uncaught error, a renderer's)    | `source`, `channel` (IPC), `error_code`, `severity`, `gh_version` (a `GhCallError`) |
| `ipc_failed`          | an IPC handler answered `{ success: false }`: git, forge, PTY, session and every other failure the renderer sees     | `channel`, `error_code`                                                             |
| `git_host_abandoned`  | git's utility process dies twice in a row before answering, and git runs in main for the rest of the run; once a run |                                                                                     |
| `process_gone`        | a process of Dash's ends without Dash asking it to, or its window stops answering (`processEvents.ts`)               | `kind` (`renderer`, `gpu`, `utility`, `other`), `reason`                            |
| `app_ended_uncleanly` | the launch after a run that did not end its quit: a crash, a kill, lost power, the forced exit                       | `phase` (`running`, `quitting`), `from_version`                                     |

`process_gone.reason` is Electron's own word (`crashed`, `oom`, `killed`, `abnormal-exit`, `launch-failed`, `integrity-failure`, `memory-eviction`), or `unresponsive`; never the process's name. Once an hour per kind and reason. A clean exit isn't sent, nor anything once a quit began, as Dash ends its own processes then. `app_ended_uncleanly` reads `run` in `telemetry.json`: `running` from launch, `quitting` from the first moment of a quit, `clean` once its steps end (or as Windows ends the person's session, where no quit runs), so `quitting` is a quit that hung (the forced exit after 8 s) or was cut off.

A renderer frame names the minified bundle; PostHog shows it in the source, from the source maps. Main's code isn't minified, and its frames carry their source lines.

- **The id.** The build ends each renderer script with a debug id, which its map has too (`sourcemapDebugIds`, `vite.config.ts`). `before_send` reads it from the script a frame names and sends it as the frame's `chunk_id` (`rendererChunkId.ts`); PostHog finds the map by that alone. A script without one sends none, and its frame stays minified. The id comes from the script's code alone, so a release that only moves lines in the source keeps it and replaces the map: an older version's frames can then show a line that is off.
- **The maps** are built but not packaged. Each release build keeps them, with their scripts, as the `renderer-maps-<platform>` artifacts of `build.yml`, and its `upload-source-maps` job sends the three platforms' to PostHog. No release waits for that job: a failed upload leaves a warning on the run.
- **The key** is the repository secret `POSTHOG_API_KEY`: the key of a PostHog service principal with the source maps preset (scope `error_tracking:write`), for project 143323 (EU Cloud). Only that job's upload step reads it, as the CLI's `HOG_PERSONAL_API_KEY`, and only on `main`; without it the job says so and uploads nothing.
- **PostHog's CLI** (`hog`) is the Linux binary's own npm package, taken by version and SHA-512. To update it, change both in the job: the hash is the package's `dist.integrity` on npm, from base64 to hex.

An IPC `channel` is the channel's name, or `channel#op` for a channel that carries several ops (`src/main/ipc/reportKey.ts`): the op is read from the call's first argument and kept only if it is one of that channel's allowed literals, so no renderer string reaches telemetry. A channel that replaced several reports its failures under its own name, so the IPC failures tile (`JCUz6pOY`) loses continuity for the channels it replaced.

Renamed channels report under their new name from the release that renamed them. To read the IPC failures tile across a rename, sum the old and new names:

| Old                                                                                 | New                                                               |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `ado:check-configured`, `ado:az-tenant`, `ado:test-connection`                      | `ado:checkConfigured`, `ado:azTenant`, `ado:testConnection`       |
| `ado:save-config`, `ado:get-config`, `ado:remove-config`                            | `ado:saveConfig`, `ado:getConfig`, `ado:removeConfig`             |
| `ado:connections-writable`, `ado:search-work-items`                                 | `ado:connectionsWritable`, `ado:searchWorkItems`                  |
| `github:check-available`, `github:search-issues`                                    | `github:checkAvailable`, `github:searchIssues`                    |
| `pty:snapshot:get`, `pty:snapshot:clear`                                            | `pty:getSnapshot`, `pty:clearSnapshot`                            |
| `pty:remoteControl:enable`, `pty:remoteControl:getAllStates`                        | `pty:enableRemoteControl`, `pty:getRemoteControlStates`           |
| `ports:liveness:get`                                                                | `ports:getLiveness`                                               |
| `ports:service:run` (and `#op`), `ports:service:status`, `ports:service:releaseTab` | `service:run` (and `#op`), `service:status`, `service:releaseTab` |
| `db:getProjects`, `db:saveProject`, `db:deleteProject`                              | `project:list`, `project:save`, `project:delete`                  |
| `db:archiveProject`, `db:restoreProject`                                            | `project:archive`, `project:restore`                              |
| `db:getTasks`, `db:reorderTasks`                                                    | `task:list`, `task:reorder`                                       |
| `agents:list`, `slashCommands:list`                                                 | `claude:listAgents`, `claude:listSlashCommands`                   |
| `app:detectClaude`, `app:getClaudeAttribution`                                      | `claude:detect`, `claude:getAttribution`                          |
| `app:detectGit`                                                                     | `git:detect`                                                      |
| `events:snapshot#pty:usageLimit`                                                    | `events:snapshot#usage:limit`                                     |
| `session:list`                                                                      | `events:snapshot#session:list`                                    |

**What is a fault.** An error is reported unless it is an answer: its class extends `ExpectedError` and its `cause`, if it has one, is an answer too, its caller aborted it, a program Dash ran failed, the system says something is absent or offline (a call out of its time and a certificate the machine doesn't trust included), or text from outside didn't parse. `isExpected` in `src/shared/caught.ts` is the only place that decides it. A program that couldn't read the call Dash wrote is not an answer: `gh` refusing a field, flag, command or number of arguments it doesn't know, or GitHub a query it can't read, is a `GhCallError` (`src/main/services/forge/forgeErrors.ts`). An old `gh` refuses a newer field in the same words, so those reports carry `gh_version`, the numbers of `gh --version` (`M.m.p`, or `unknown`), to tell a `gh` to update from a mistake of Dash's; no other report does. It is asked when such a call fails, in the folder the call ran in (`ghVersion.ts`). A GitHub Enterprise Server's refusal of a field is taken for its age and isn't reported. Nor is more output than Dash reads an answer, of git or of `gh`: the bound is Dash's. A file in the person's own folder that Dash may not read, or a link there that loops, is an answer, said where it is read (`readRefusal`, `src/main/services/git/personsFile.ts`); `EACCES` and `EPERM` anywhere else are faults. A git host that ends is one fault, `gitHost.exit`, unless Dash is quitting; the runs it takes with it are answers. A catch that doesn't rethrow calls `caught(where, error, note?)`, which logs a fault (`[fault] [where] …` on stderr or in the console, note and message included) and sends it; an expected error is logged only when there is a note. `where` is a name written in the code. Lint holds every handler to it (`scripts/guard/caughtErrors.mjs`, `no-console`): only a `catch` around one simple statement may drop its error, and printing or voiding it is dropping it. One that only makes words of its error (`errorText`, `problemOf`, `String`, `.message`) reports it too, around one statement as well: `toast.failure` does both. `then`'s second argument is a handler, but where both arguments are the same function, which goes on either way and leaves the error to the promise's holder. Lint doesn't see words made by any other function, a named handler that only prints (`.catch(log)`; `.catch(console.warn)` it does), a handler that ends by throwing a new error without the caught one as its `cause`, a `finally` that returns, nor what `Promise.allSettled` rejected: pass its parts to `caughtParts`. An uncaught error is a fault whatever its class, but for a call given up in the renderer; so is a message from the renderer whose arguments don't fit its contract.

**What is sent of one**, for the error and up to three causes: its class; its code (`EPERM`, an exit code); where it was caught, which stands where the message would; and its stack's frames, without the key a method was called by (`errorParts`, `src/shared/telemetry.ts`); and of a `GhCallError`, `gh_version`. Never its message: that can hold a path, a branch, a prompt or a program's output, and no rule can tell. posthog-node is given a new error made of those parts, never the caught one. The client's `before_send` (`exceptionReport.ts`) drops an `$exception` Dash didn't build itself, and any property off the allowlist on every event, then rebuilds each frame from the fields Dash sends: a frame's file is its path in Dash's bundle (`app:/dist/...`), or in the checkout's `dist` and `node_modules` for main in a dev run, never where that is installed, and any other frame but Node's own is dropped, with the source lines posthog-node attached. In a dev run that includes the renderer's, which come from the Vite server's address. A frame in one of the renderer's scripts also gets that script's debug id, which is made by the build.

`$exception` sources: the `where` of a `caught`; `uncaughtException`, `unhandledRejection` (main); `ipc` (a handler threw, with its `channel`); and from the renderer, each with `renderer:` ahead, a `caught`'s `where`, `window`, `unhandledrejection`, `boot.<module>` (a store module's init failed), `react-uncaught` and `react-caught` (React 19's root error callbacks; `react-caught` is an error an error boundary caught: `app/ErrorBoundary.tsx` wraps the whole window, and the left sidebar, the main column and the task sidebar each, so one area failing shows a calm fallback with "Try again" and leaves the others usable, and the root's fallback offers "Reload"). One fault is sent once, however often it is caught: an error with a cause already sent, or that was itself the cause of one sent, is not sent again (`TakenErrors`). Reports are throttled: one an hour per source, channel, and the class, code and stack of the error and of each cause sent with it (not `gh_version`), and 30 an hour in all (`errorThrottle.ts`), `process_gone` among them; an uncaught error in main is sent at once, the rest within 30 seconds; `ipc_failed` has its own 30, one a minute per channel and code. StopFailure counts are `turn_failed` by `error_type`, one of the contract's values (`STOP_FAILURE_ERRORS`; a newer one is `unknown`) or `supervisor`.

## The primary dashboard

[Dash usage overview](https://eu.posthog.com/project/143323/dashboard/578348) (PostHog project 143323, EU; pinned and shared). Anyone can see it, read-only, at the [public dashboard](https://eu.posthog.com/shared/P-4kS1b8eR5ntVTBWAOtgMb5aI7mxw), which Settings → Telemetry links to beside this file. Every insight filters `is_dev` is not `true`: the project's test-account filter is empty, and dev runs before the dev guard sent `is_dev = true` with Electron's version as `app_version`. Each insight keeps its own date range (the dashboard sets none); trends default to the last 90 days. "From v0.25" marks events that no released build sends yet; those tiles fill in once it ships.

| Section     | Tile                                             | Insight    | Event(s)                                                                                                        | Breakdown / formula                                   | Interval  | Data       |
| ----------- | ------------------------------------------------ | ---------- | --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | --------- | ---------- |
| Activity    | Active installs (DAU / WAU / MAU)                | `XMxNXQez` | `daily_active_user` unique, weekly active, monthly active                                                       |                                                       | day       | live       |
| Activity    | DAU / MAU ratio                                  | `zsqO1nYX` | `daily_active_user` unique / monthly active                                                                     | A / B, 7-day smoothing                                | day       | live       |
| Activity    | New installs per week                            | `Ku0uQ0ux` | `app_started` first time for user                                                                               |                                                       | week      | live       |
| Activity    | Setup failures                                   | `bo2i3ngg` | `claude_cli_missing` unique; `turn_failed` unique where `error_type = authentication_failed`                    |                                                       | week      | from v0.25 |
| Activity    | Stickiness: active days in the last 28           | `fVlJRsxD` | `daily_active_user` (stickiness)                                                                                | days active of 28                                     | day       | live       |
| Activity    | Lifecycle: new, returning, resurrecting, dormant | `6HAmnnPG` | `daily_active_user` (lifecycle)                                                                                 |                                                       | week      | live       |
| Activity    | Weekly retention of new installs                 | `osZSimva` | first `app_started` → `daily_active_user` (retention)                                                           | 12 weeks                                              | week      | live       |
| Usage depth | Per active install, per week                     | `6CZdmD5O` | `task_created`, `terminal_started`, `turn_completed`, `file_opened` totals / `daily_active_user` unique         | A/E, B/E, C/E, D/E                                    | week      | partly     |
| Usage depth | Time Dash stays open (median, p90)               | `AKAUG6ff` | `app_session` median and p90 of `session_duration_ms`                                                           | / 60000 (minutes); too low before 0.41.0 (2026-12-25) | week      | live       |
| Usage depth | Tasks created by source                          | `G0qdMn2I` | `task_created` total                                                                                            | `source`                                              | week      | live       |
| Usage depth | Task churn: created, archived, deleted           | `EJjB926p` | `task_created`, `task_archived`, `task_deleted` totals                                                          |                                                       | week      | live       |
| Usage depth | Sessions: started, woken, slept, restarted       | `v2SaXWRz` | `session_started`, `session_woken`, `session_slept`, `session_restarted` totals                                 |                                                       | week      | from v0.25 |
| Usage depth | Review mode                                      | `xqN4lQe7` | `review_mode_entered` unique; `pr_review_submitted` total, and total where `ok = false`                         |                                                       | week      | from v0.25 |
| Usage depth | Turn length                                      | `OmDBViun` | `turn_completed` total                                                                                          | `duration_bucket`                                     | week      | from v0.25 |
| Usage depth | Interrupted turns                                | `mF151W8E` | `turn_completed` where `interrupted = true` / all `turn_completed`                                              | A / B                                                 | week      | from v0.25 |
| Usage depth | Waits on the user                                | `ImaFttWB` | `wait_ended` total                                                                                              | `duration_bucket`                                     | week      | from v0.25 |
| Usage depth | Parallel work                                    | `P1M5FNSC` | `usage_snapshot` total (install-days)                                                                           | `peak_busy_sessions`                                  | week      | from v0.25 |
| Usage depth | Active time a day                                | `QJxQb6Q5` | `daily_active_user` total where `active_minutes_bucket` is set                                                  | `active_minutes_bucket`                               | week      | from v0.25 |
| Usage depth | Tasks that ship                                  | `0YUdjNPL` | `pr_opened`, `branch_merged` totals                                                                             |                                                       | week      | from v0.25 |
| Claude Code | Claude Code version mix                          | `ELfC0pa2` | `daily_active_user` unique                                                                                      | `claude_version`, percent stacked                     | week      | from v0.25 |
| Claude Code | Claude Code update restarts                      | `QntmGOMs` | `claude_update_detected` unique; `claude_update_restart_requested` unique where `mode = now`, `mode = whenDone` |                                                       | week      | from v0.25 |
| Claude Code | Claude Code contract drift                       | `rN1m0r74` | `claude_contract_drift` total                                                                                   | `source` × `kind`                                     | week      | from v0.25 |
| Claude Code | Contract drift by Claude Code version            | `U2SNfa9n` | `claude_contract_drift` unique installs (table)                                                                 | `claude_version` × `source` × `field_path`            | all time  | from v0.25 |
| Reliability | Exceptions by source                             | `EeFErvlG` | `$exception` total                                                                                              | `source`                                              | week      | live       |
| Reliability | IPC failures by channel                          | `JCUz6pOY` | `ipc_failed` total                                                                                              | `channel`                                             | week      | from v0.25 |
| Reliability | Failed turns by error type                       | `M20qb3EH` | `turn_failed` total                                                                                             | `error_type`                                          | week      | from v0.25 |
| Reliability | Error-tracking issues                            | `fchb3xWN` | SQL: `$exception` grouped by `$exception_issue_id`, joined to `system.error_tracking_issues`                    | status, type, source, count, installs, last seen      | 90 days   | live       |
| Releases    | Dash version mix                                 | `0NHC8XDl` | `daily_active_user` unique                                                                                      | `app_version`, percent stacked                        | week      | live       |
| Releases    | Platform and architecture                        | `lo4veYDY` | `daily_active_user` unique                                                                                      | `platform` × `arch`                                   | last 30 d | live       |
| Releases    | Dash updates                                     | `C52EbxZh` | `app_update_available`, `_downloaded`, `_installed` unique; `app_update_failed` total                           |                                                       | week      | from v0.25 |

Setup failures sits beside New installs (the row is four 3-wide tiles); Parallel work, Active time a day and Tasks that ship are a row at the end of Usage depth; Dash updates is beside Platform and architecture. Each new insight's description says "Fills in from Dash v0.25"; the section text cards still name only the earlier events (the PostHog MCP tool set has no text-card edit), so update them by hand.

The issues table leaves out issue descriptions on purpose: exceptions from earlier releases carry message text, user paths among it, and the dashboard is shared.
