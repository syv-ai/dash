# Dash

Desktop app for running [Claude Code](https://docs.anthropic.com/en/docs/claude-code) across multiple projects and tasks, each in its own git worktree.

The main idea: you open a project, create tasks, and each task gets an isolated git worktree with its own branch. Each task's Claude Code session runs under Claude Code's own session supervisor (`claude --bg`) inside that worktree and is shown in a real terminal (xterm.js + node-pty via `claude attach`), so you can have multiple tasks going in parallel without branch conflicts — and sessions keep running when you switch tasks, reload, or quit Dash.

## What it does

- **Project management** — Open any git repo as a project, or clone from a URL. Tasks are nested under projects in the sidebar. Drag-and-drop to reorder projects. Project overview dashboard shows all tasks, activity status, and quick actions.
- **Git worktrees** — Each task gets its own worktree and branch.
- **Sessions that outlive the window** — Task sessions are owned by Claude Code's supervisor, not by Dash: switching tasks, reloading or quitting Dash only detaches the terminal, and opening the task attaches again with a recap. Sessions idle for about an hour are parked by Claude Code and resume on the next open. Sessions started outside Dash inside a project show up under "Other sessions" and can be attached, stopped, removed or adopted as a task.
- **Terminal** — Full PTY terminal per task (`claude attach` in fullscreen mode; `←` on an empty prompt opens Claude Code's agent view, Esc leaves it, Ctrl+Z detaches). Shift+Enter sends multiline input. File drag-drop pastes paths. Clickable file paths open in your IDE. 16 terminal themes.
- **Shell drawer** — Separate shell terminal alongside the task terminal. Configurable position (left, right, or replacing main content).
- **File changes panel** — Real-time git status with staged/unstaged sections. Stage, unstage, discard per-file. Click to view diffs.
- **Diff viewer** — Full file or configurable context lines. Unified diff with syntax highlighting. Select lines to add inline comments and send them to the terminal.
- **Commit graph** — Visualize branch history with a DAG-style commit graph per project.
- **GitHub issues** — Search and link issues to tasks. Auto-posts branch comments on linked issues. PR link badge in task header.
- **Azure DevOps** — Search and link ADO work items to tasks. PR detection and branch comments. Per-project ADO configuration with PAT token storage.
- **Remote control** — Generate a QR code / URL to control a task's terminal from another device.
- **Activity indicators** — Busy (amber), waiting, idle (green) and sleeping (grey) status per task, driven by Claude Code hooks and reconciled against `claude agents --json`, with desktop notifications and sound alerts (chime, cash, ping, droplet, marimba).
- **Editor integration** — Open changed files in your editor (Cursor, VS Code, Zed, or `$VISUAL`/`$EDITOR`) with line navigation. Clickable file paths in terminal output.
- **Commit attribution** — Configurable co-author line on commits (default, none, or custom text).
- **Task archiving** — Archive inactive tasks to keep the sidebar clean; restore when needed.
- **Auto-update** — Background update checking with manual download and install.
- **Customizable keybindings** — Remap any shortcut from Settings.
- **Dark/light theme**

## Controlling Dash from other agents

Dash ships a command line, `dashctl`, that lets Claude Code sessions create and drive tasks. It runs on macOS and Linux and only talks to Dash on 127.0.0.1.

```bash
dashctl help                              # every command
dashctl tasks create "Fix the flaky test" --project dash --prompt - <<'PROMPT'
The login test fails one run in five on CI. Find out why and fix it.
PROMPT
dashctl tasks wait <task-id> --until idle
dashctl tasks output <task-id> --lines 80
dashctl review drafts-create --help       # one command's flags
```

Dash writes it to `control/bin/dashctl` in its data folder each time it starts. It is a small `sh` + `curl` script that hands its words to Dash, which owns the commands, so an older copy still runs the newest Dash's (all but `tasks watch` and `system watch`, which stream: an older copy gets a refusal). `--project` takes a project's name, id or path (relative to where you run it): the project's folder, one inside it, or a git worktree of it. `dashctl version` prints Dash's version and whether it is a packaged build, as `{"version":"0.22.0","packaged":true}` (`false` for a dev run). A comment body comes on stdin; any input that can come on stdin does when given as `-`, like `--prompt -` above. Results are JSON on stdout (`tasks watch` and `system watch`: one JSON line per change, as it happens); a usage error (bare `dashctl` too) exits 2 and a refusal exits 1, both on stderr. An answer cut off exits 1; so does a stream that ends on an `{"error":…}` line or because Dash quit. A stopped watch exits 128 + the signal (143 for SIGTERM).

### Agents inside a task

Turn on **Dash access** in the New Task dialog (or later in the task's settings; changing it restarts the session). The task's agent can then run `dashctl` for its own project: it sees itself, the tasks under it and the tasks it created, and can create tasks only in its own project. A task it creates goes under its own in the sidebar, or beside it when its own is already under a main task, whose agent then sees it too.

Dash puts it all in the task's `--settings` file, rewritten at every session start: the task's caller id and token in `env`, a SessionStart hook that appends `dashctl`'s folder to `PATH` (through `CLAUDE_ENV_FILE`), and allow rules for the read-only commands. It also writes two skills to `.claude/skills/` in the task's checkout: `dash` explains `dashctl`, and `dash-review` the PR review workflow (reading the PR and its threads, notes vs comments, where a draft goes, replies on your own PR, the review summary). Both name `dashctl`'s full path in case a session's `PATH` lacks it. They are kept out of git through `.git/info/exclude`, not the repo's `.gitignore`, and removed at the task's next session start once Dash access is off. A skill the repo already has by either name, without Dash's marker, is left alone.

On macOS and Linux, every Bash command a task's session runs, Dash access or not, sees `DASH_CPU_BUDGET`: the cores divided by the tasks in the middle of a turn as it starts, but never below 2 cores, through a SessionStart hook in the same settings file. Any task Dash shows as waiting on you counts as in a turn, also one waiting for you to continue after a usage limit reset; a test suite left running in the background after its turn ended isn't counted. No tool reads the variable by itself; pass it to a worker cap, like `maxWorkers: Number(process.env.DASH_CPU_BUDGET) || undefined` in a Vitest config.

On macOS, those Bash commands also give way to your own apps when the processor is busy (**Settings → Performance → Command priority**, Low by default): a second hook has each command start its shell again under `taskpolicy -c utility`. A change applies from the next command; what is already running keeps its priority. Lines that your own SessionStart hooks add to `CLAUDE_ENV_FILE` ahead of Dash's run twice at Low, so they must be safe to (a `cd ..` would go up two folders). So do the startup files your shell reads for every command: `.zshenv` in zsh, the file `BASH_ENV` names in bash, and a login shell's profile (`.zprofile`, `.bash_profile`). A command with a `DYLD_*` variable set runs at normal priority, as macOS would strip the variable on the way through `taskpolicy`. Hooks and stdio MCP servers aren't covered, and neither is Linux or Windows.

Every task, Dash access or not, also gets a `dash-feedback` skill (`.claude/skills/dash-feedback/`, kept out of git the same way). When the agent misses something in Dash, finds a Dash skill unclear, or its user has something to say about Dash itself, it drafts a GitHub issue on this repository for the user to submit, through the **Agent feedback** issue form, or with `gh` when asked. Nothing from the user's project goes in it: the repository is public.

The switch's default comes from the project's settings ("Dash access for new tasks"), which is stored as `taskDefaults.dashAccess` in `.dash/config.json`. To set a personal default without changing the shared file, put the same key in `.dash/config.local.json`.

### Dash's orchestrator

Dash has one session that belongs to no project: the **Orchestrator**, at the foot of the sidebar. Its `dashctl` is the orchestrator's and a task's both: it sees every project that isn't archived and their tasks, may run the orchestrator-only commands below, and names any project with `--project`. Its session starts the first time you open it, in a folder of Dash's own (`orchestrator` in Dash's data folder), with its own appended system prompt. It can't be archived or deleted, and it keeps Dash access. **Settings → Orchestrator** sets its model, permission mode (Yolo included, after a confirm that says what stops asking you), the role prompt Dash appends, extra `claude` arguments and whether it may be put to sleep, and shows the command Dash runs for it; a change takes effect when its session next starts. Dash's control API refuses any other task or orchestrator caller that names it. There is none on Windows, where the control API doesn't run. Turning it off in **Settings → Orchestrator** takes its row away, puts its session to sleep and cuts its `dashctl` off on its next call; it doesn't depend on **Let other agents control Dash**.

### An orchestrator outside Dash

In **Settings → Orchestrator**, turn on **Let other agents control Dash**. That's all: `dashctl` finds Dash's port and the orchestrator token by itself. Settings shows `dashctl`'s path to run it by; in a Holi vault, the Dash plugin (`syv-ai/holi-plugins`, folder `dash`) puts it on the agent's `PATH`.

With the switch off, `dashctl` asks you in Dash (Allow turns it on). After a Deny, or no answer, Dash refuses every outside caller without asking for two minutes, not only the one you denied.

The orchestrator sees every project that isn't archived. Turning the switch off cuts it off on its next call.

### Commands

| Command                      | What it does                                                                                                          | No prompt in a task |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------- |
| `projects list`              | List projects (orchestrator only)                                                                                     |                     |
| `projects add <path>`        | Open a folder already on this machine as a project (orchestrator only)                                                |                     |
| `projects configure`         | Change a project's system prompt, compact window and task defaults (orchestrator only)                                |                     |
| `tasks list`                 | List tasks with their state: idle, working, waiting, error, stopped or needs-trust                                    | yes                 |
| `tasks get <task-id>`        | One task: name, branch, worktree path, state and what it waits for                                                    | yes                 |
| `tasks create <name>`        | Create a task (new worktree by default, in place without git) and start its session                                   |                     |
| `tasks link <task-id>`       | Link a GitHub issue or ADO work item to a task (also `tasks create --issue`)                                          |                     |
| `tasks wait <task-id>`       | Wait up to 110 s until a task is idle, waiting, not working, or changes state                                         | yes                 |
| `tasks watch [task-id]`      | Print a JSON line per task change until stopped; meant to run in the background                                       | yes                 |
| `tasks output <task-id>`     | The last lines of a task's terminal as plain text                                                                     | yes                 |
| `tasks wake <task-id>`       | Make sure a task's session is running                                                                                 |                     |
| `tasks message <task-id>`    | Send a task's session a message (body on stdin), starting it if stopped                                               |                     |
| `tasks reply <task-id>`      | A task's reply to a message, from its transcript (`--message-id`)                                                     | yes                 |
| `tasks notify`               | From a task: reach the sender of a message later (`--to <message-id>`, stdin)                                         |                     |
| `tasks open <task-id>`       | Bring Dash to the front with the task open                                                                            |                     |
| `tasks archive <task-id>`    | Archive a task (never the caller's own task, nor a main task with open tasks under it)                                |                     |
| `tasks restore <task-id>`    | Restore an archived task                                                                                              |                     |
| `tasks delete <task-id>`     | Delete a task, its worktree and optionally its branch (orchestrator only; never a main task with open tasks under it) |                     |
| `tasks restart <task-id>`    | Restart a task's session in the same conversation (never the caller's own task)                                       |                     |
| `tasks configure <task-id>`  | Change a task's effort, folders, extra arguments or env vars, as Task settings does                                   |                     |
| `show <path>`                | Open a file in the task's editor, Markdown and HTML rendered (`--lines` to point)                                     | yes                 |
| `system get`                 | The machine's memory, pressure and load, and each task's heaviest processes                                           | yes                 |
| `system watch`               | Print a JSON line per memory warning or left-running process; run it in the background                                | yes                 |
| `services list`              | A task's services from `.dash/ports.json`, with ports and whether they're up                                          | yes                 |
| `services start <label>`     | Start a service's run command in a Dash terminal tab                                                                  |                     |
| `services stop <label>`      | Stop a service                                                                                                        |                     |
| `services output <label>`    | The last lines of a service Dash started                                                                              | yes                 |
| `review pr`                  | A PR's overview: description, branches, reviewers, checks, changed files                                              | yes                 |
| `review threads`             | A PR's review threads and their comments (`--state unresolved\|resolved\|all`)                                        | yes                 |
| `review drafts-list`         | A task's notes and draft review comments on a PR (`--all-prs` for every PR)                                           | yes                 |
| `review drafts-get <id>`     | One note or draft, as `drafts-list` shows it                                                                          | yes                 |
| `review drafts-create`       | Write a note, or draft a review comment on a PR's lines or file, or a reply to a thread                               |                     |
| `review drafts-update <id>`  | Change or move a note or draft, the person's or the agent's (`--body -` reads stdin)                                  |                     |
| `review drafts-delete <id>…` | Delete notes or drafts by id, or `--all --number <pr>`                                                                |                     |
| `review summary-get`         | A task's draft review summary for a PR (its PR-level comment)                                                         | yes                 |
| `review summary-set`         | Draft the review summary, posted with the verdict on Submit                                                           |                     |
| `review open`                | Bring Dash to the front on the task in review mode for a PR                                                           |                     |

The `review` commands work on the PR a task is in review mode for (picked from the task sidebar's PR button, which lists the open PRs from and into the task's branch), else the task branch's own open PR (`--number` picks another). `review pr` and `review threads` read it; the rest put notes and draft comments into the task's review mode and diff editor. A comment is for the PR's author; a note is for the developer and stays local (the person can promote it). A reply to a thread (`drafts-create --reply-to <thread-id> --kind comment`) takes the thread's file and lines. Nothing is posted: the person reads the drafts, edits them and posts them, as a review with a verdict on someone else's PR, or reply by reply on their own. An agent can change or delete any of the task's notes and drafts, the person's too; the person sees every change before posting. A line draft records the PR head it was written on; once the author pushes, `drafts-list` marks it `moved` and posting the review holds it back. Writes take `--if-unchanged-since` (a draft's `revision`, the summary's `updatedAt`, as last read) and answer 409 when the person changed the draft or summary since.

Every task the commands return has two fields for messaging it with Claude Code's `SendMessage`: `messageAddress` (`uds:<socket>` while its session runs, otherwise `null`) and `messaging` (`direct`, or `needs-approval` for a task in `bypassPermissions`).

Inside a task, the read-only commands (marked above) run without a permission prompt, so a task started by an orchestrator doesn't stall on a lookup. Commands that change something ask in the default and accept-edits modes; in auto mode (the default) Claude Code's classifier can approve them on its own, and in `bypassPermissions` nothing asks.

### Talking to a task

An orchestrator on any harness (Claude Code, Codex, Pi, a script) talks to a task through Dash, with no one opening Dash:

1. `dashctl tasks list` to find the task.
2. `dashctl tasks message <task-id>` with the message on stdin. A stopped session is started first. Dash writes the message once into the session's own inbox, so it works for a task in `bypassPermissions` too. The task sees a header line naming the sender (`--from`, default "an orchestrator") and the message id.
3. `dashctl tasks reply <task-id> --message-id <id>` reads the answer: the task's last message of the turn the message started. `status` is `pending` until the task stops working, then `done`.

To follow tasks without polling, keep `dashctl tasks watch` running in the background (Claude Code's `run_in_background` or Monitor): it prints each task's view, then a `{"event":"task",…}` line whenever one changes and `{"event":"removed",…}` when one is archived or deleted. A task messaged since the watch started also gives a `{"event":"reply","messageId":…,"text":…}` line once it has answered, so you don't need `tasks reply`. Give a task id to watch just that task; it then ends once the task is removed. A watch also ends, on an `{"error":…}` line, once the caller's access is turned off.

A task with Dash access can also reach you after that turn (a review came in, a build failed) with `dashctl tasks notify --to <message-id>`. Your watch prints it as `{"event":"notice","taskId":…,"inReplyTo":…,"text":…}`, where `inReplyTo` is the `messageId` your `tasks message` returned. A watch gets notices only from tasks it sees. Dash knows every outside orchestrator as the same sender, so each of their watches gets the notice, and `inReplyTo` tells yours apart. When no watch of yours sees the task, Dash holds the notice for your next watch that does, and shows the person a notification in Dash. A task without Dash access can only answer within the turn a message starts.

An idle task starts a turn with the message. One whose turn is running (it works, or waits on a prompt with its turn still going) reads it after the tool call in flight; the result then says `queued: true`, and the reply may be mixed with the turn's other work. Never send a message again after an error that says it may have been delivered: a message sent twice is a turn taken twice. Message ids live in Dash's memory, so `tasks reply` can't find one after Dash restarts. A task whose session started before this version of Dash has no inbox known: `dashctl tasks restart <task-id>` (same conversation) fixes it.

Claude Code's own `SendMessage` to a task's `messageAddress` still works too. A task whose `messaging` is `needs-approval` runs in `bypassPermissions`, so such a message is held until someone clicks Deliver in the task's pane in Dash, and a stopped session's old address fails with `ENOENT`.

### Safety rules

- Tasks created through the API never run in `bypassPermissions`: a project that defaults to it gives them auto mode instead.
- Dash doesn't assume a task created through the API is unattended. For one nobody watches, pass `--deny-instead-of-prompting`: it can't wait on a permission prompt or a question, and is told to state its assumptions and continue.
- Dash doesn't set Claude Code to accept messages from other sessions without asking for a task in `bypassPermissions`. That would let any local session feed input to a session that has permission prompts off. `dashctl tasks message` is delivered with the task's own inbox token instead, which only Dash holds (in memory), so only a caller Dash lets in (the orchestrator token, or a task with Dash access acting on a task it sees) gets a message to a task that way. Claude Code still tells the task the message came from another session, so it can't approve anything on the person's behalf.
- Dash never accepts Claude Code's workspace trust prompt for an agent. A task that needs it reports `needs-trust` until you open it in Dash.
- Anything running as your user on this machine can read the tokens under Dash's data folder, so the API trusts the local user. Leave orchestrator access off when you don't use it.

## Install

Download the latest build from [Releases](https://github.com/syv-ai/dash/releases/latest):

- **macOS** (Apple silicon): open the `.dmg` and drag `Dash.app` to `/Applications`.
- **Linux** (x64): the `.AppImage`; make it executable and run it.
- **Windows** (x64): run the `.exe` installer.

Dash needs:

- [Claude Code](https://docs.anthropic.com/en/docs/claude-code) 2.1.257 or newer (`npm install -g @anthropic-ai/claude-code`, then `claude update`)
- Git 2.15 or newer

## Development

You need Node.js 24 (see `.nvmrc`) and [pnpm](https://pnpm.io/) 12, which `packageManager` in package.json pins: an older pnpm switches to it on its own unless you turned that off.

```bash
pnpm install  # also rebuilds the native modules for Electron
pnpm dev      # Vite on port 3000, and Electron pointing at it
```

Renderer changes hot-reload; main-process changes need a restart. A dev run keeps its data apart from an installed Dash's, so the two run side by side and outside `dashctl` calls keep going to the installed app. [CLAUDE.md](CLAUDE.md) covers the data folders, running on real data, a second dev instance, the smoke and perf runs, and the code's rules.

To rebuild and launch only the main process:

```bash
pnpm build:main
pnpm exec electron . --dev
```

`pnpm verify` runs the type-check, lint and tests, as CI does.

## Build

```bash
pnpm build           # compile main and renderer
pnpm package:mac     # build, then package a .dmg
pnpm package:linux   # build, then package an AppImage
pnpm package:win     # build, then package an installer
```

Output goes to `release/`.

## Project structure

- `src/main/`: the Electron main process: services, IPC handlers, the database, the control API ([src/main/CLAUDE.md](src/main/CLAUDE.md)).
- `src/renderer/`: the React UI: features, stores, the design system ([src/renderer/CLAUDE.md](src/renderer/CLAUDE.md)).
- `src/shared/`: pure code both processes run, and the IPC contract between them.
- `scripts/`: the guards behind `pnpm lint`, the git hooks, and the smoke and perf runs.
- `release-notes/`: one file per release, and `unreleased.md` for what's next.

## Default keybindings

⌘ ⌥ ⇧ on macOS; Ctrl, Alt, Shift on Windows and Linux.

| Shortcut | Action              |
| -------- | ------------------- |
| `⌘N`     | New task            |
| `⌘K`     | Find task           |
| `⌘⇧K`    | Next task           |
| `⌘⇧J`    | Previous task       |
| `⌘⇧A`    | Stage all files     |
| `⌘⇧U`    | Unstage all files   |
| `⌘⇧G`    | Commit graph        |
| `⌘,`     | Open settings       |
| `⌘B`     | Toggle sidebar      |
| `⌘⌥B`    | Toggle task sidebar |
| `⌘O`     | Open folder         |
| `` ⌘` `` | Focus terminal      |
| `⌘J`     | Toggle shell        |
| `⌘F`     | Find in terminal    |
| `⌘S`     | Save file           |
| `⌘W`     | Close editor tab    |
| `Esc`    | Close overlay       |

All keybindings can be changed in Settings → Keybindings.

## Tech stack

|          |                                             |
| -------- | ------------------------------------------- |
| Shell    | Electron 42, electron-updater               |
| UI       | React 19, TypeScript, Tailwind CSS 4, Radix |
| Build    | Vite 8, pnpm                                |
| Terminal | xterm.js + node-pty                         |
| Editor   | Monaco                                      |
| Database | SQLite (better-sqlite3) + Drizzle ORM       |
| Package  | electron-builder                            |

## Data storage

- **Data folder**: `~/Library/Application Support/Dash/` on macOS, `~/.config/Dash/` on Linux, `%APPDATA%\Dash\` on Windows; a dev run uses `Dash-dev/` beside it, and `DASH_USER_DATA_DIR` overrides both
- **Database**: `app.db` in the data folder
- **Terminal snapshots**: `terminal-snapshots/` in the data folder
- **Worktrees**: `{project}/.claude/worktrees/{task-slug}-{hash}/` (ignored via `.git/info/exclude`; tasks from before 0.16 keep theirs at `{project}/../worktrees/`)
- **Hook port**: `hook-port` in the data folder while Dash runs. The hooks in each task's settings file read the hook server's port from it, so a session that keeps running after Dash quits does nothing instead of erroring
- **Control API**: `control/` in the data folder: the token secret, the API's port file, the orchestrator token, and `bin/dashctl`
- **Sessions**: owned by Claude Code under `~/.claude/jobs/` (never read by Dash; `claude agents --json` is the interface)

## Acknowledgements

Inspired by [emdash](https://github.com/generalaction/emdash).

## License

MIT
