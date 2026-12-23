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

- **Orchestrator:** Hints in its Task settings name the orchestrator, not "this task". Nothing to do.
- **Go menu:** A view that can't be shown now is greyed out, as it is in Go to….
- **Sidebar:** Leaving a task right as its editor closes no longer strands the app sidebar on its rail. Nothing to do.
- **Sidebar:** Quit in a narrow window and reopened in a wide one, Dash gives the app sidebar back. Nothing to do.
- **Git:** A failed git action says why in git's own words, without the command line. Nothing to do.
- **Tasks:** A task keeps waiting while a subagent's permission prompt is up after you deny Claude's own. Nothing to do.
- **Tasks:** Esc at a subagent's permission prompt no longer marks Claude's own turn as interrupted. Nothing to do.
- **dashctl:** `dashctl system get` reads memory, load and each task's heaviest processes; `system watch` reports changes. Nothing to do.
- **Tasks:** Each task's Bash commands see `DASH_CPU_BUDGET`, its share of the cores; cap test workers with it.
  - In `vitest.config.ts`: `maxWorkers: Number(process.env.DASH_CPU_BUDGET) || undefined`.
- **Sidebar:** The app sidebar keeps one width on a project's page and its tasks, and after a restart. Nothing to do.
- **Sidebar:** Reopening a file right after closing the last tab no longer strands the app sidebar or widens the task sidebar. Nothing to do.
- **Performance:** On macOS, tasks' commands yield to your apps: Settings → Performance → Command priority, Low by default.
- **Sidebar:** Switching tasks right after clicking the task sidebar's rail no longer strands the app sidebar. Nothing to do.
- **Sidebar:** Double-clicking a sidebar's or the terminal drawer's edge resets it, also if Dash started with it hidden. Nothing to do.
- **Git:** Dash says "diverged" only of diverged branches, says when git was stopped, and shows git in English. Nothing to do.
- **History:** A search that failed or gave up no longer shows a commit count. Nothing to do.
- **Errors:** Error messages and toasts keep git's line breaks. Nothing to do.
- **Errors:** A failed update check or GitHub PR load says why in one line. Nothing to do.
- **Tasks:** Esc at an MCP server's question no longer marks Claude's turn as interrupted. Nothing to do.
- **Tasks:** A task keeps waiting, and keeps its label, while a subagent's prompt is up and Claude goes on. Nothing to do.
- **System health:** The popover lists a task's old, heavy processes with Stop; archive and delete end them, but no detached ones.
- **Tasks:** Archive and delete now say when something the task started may still run. Nothing to do.
- **System health:** A task's memory no longer counts other tasks' sessions after a Claude Code update. Nothing to do.
- **Token totals:** Totals catch up at launch with turns Dash missed; a task counted again gets its cost at current prices.
- **Tasks:** Cancelling New task on another project keeps the task you had open. Nothing to do.
- **Editor:** The file list beside the editor stays folded or open as you left it, not as closing the editor squeezed it.
