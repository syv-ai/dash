# Unreleased

User-visible changes since the last release, one line each: `- **Area:** what changed, and what the user does now.`
Each change that users see adds its line here in the same change; at release the cut-release skill (`.claude/skills/cut-release`) turns them into `release-notes/<version>.md`.
Keep a line to one plain sentence of at most 120 characters (a closing "Nothing to do." aside), the detail left to the code and its PR. Steps a user must follow that don't fit go in indented ` -` lines under it; the release puts them under What changed's `### Steps in full`.

A `release-notes/<version>.md` is what the What's-new dialog shows, and the GitHub release:

- Front matter: `headline:` (required, one line, at most 60 characters) and `scene:` (optional, a name in `SCENES`, `src/renderer/features/notifications/releaseNotes.ts`; left out, the dialog draws the version).
- A summary: one paragraph before the first heading, at most 3 sentences and 280 characters.
- `## What you do now`: only bullets, `- **Area:** text`, each text one sentence of at most 90 characters, the action the user takes. No bullets, or no section, when there is nothing to do.
- `## What changed`: free Markdown, for the GitHub release only; the app doesn't show it.

Lengths count the text as shown, without inline code's backticks. `releaseNotes.test.ts` fails on a file that breaks any of these.

- **Token totals:** a task's total no longer drops or stalls when Claude Code cleans up old transcripts. Nothing to do.
- **Process list:** Secrets in a command line's headers, URLs, JSON, key blocks and password arguments are masked too. Nothing to do.
- **Errors:** A failed PR reply, resolve, reaction, checkout or CI read, service stop or Azure DevOps call says why in one line. Nothing to do.
- **Commit panel:** Counts read right for one hook or file, and a failed hook is marked in red, not written in it.
- **Commit panel:** A cancel after the commit says it was made; Stage fixes & retry skips edits you left unstaged.
- **Commit panel:** Cancel ends the running hook and what it started on macOS and Linux too, not git alone.
- **Commit panel:** A failed post-commit hook no longer reads as a failed commit: the panel says it was created.
- **Commit graph:** Opening another project's commit graph and closing it keeps the task you had open.
- **Commit graph:** A project that is a plain folder no longer offers one, and its key does nothing there.
- **Files:** the Files badge counts a partly staged file once, not twice.
- **Projects:** "No tasks yet" shows only once the tasks have loaded, not for a moment at launch.
- **Terminal drawer:** it opens at the height you gave it; the first time, or if set to its least, at its default.
- **Sidebars:** they keep the widths you gave them through a narrow window, a hide or a task switch.
- **Sidebars:** a task sidebar with an open editor opens again at the width it last had.
- **Terminal drawer:** Terminal on the task sidebar's rail opens it, also when a file opens over it.
- **Sidebars:** ⌘B while the app sidebar is still coming back from beside an editor leaves it open.
- **Tasks:** Dash's skill tells agents what a restart cuts and empties, so they save their state first. Nothing to do.
- **Reviews:** how agents review a PR is now a skill of its own, `dash-review`, loaded only when needed. Nothing to do.
- **Usage:** the context circle and its alert go by the size Claude Code compacts at, so the alert can come sooner.
