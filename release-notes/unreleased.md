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

- **Sidebar:** Tasks keep their place in the Tasks view and the rail whatever their agent is doing.
- **Sidebar:** A task's marks (M, star, PR, remote control) and a project's new-memory count follow the name.
- **Sidebar:** Hover a task's name for its full name, project, branch, state and context.
- **Sidebar:** The show/hide sidebar button stays at the start of the main pane's top row.
- **Task header:** The project's name leads the header, and the branch is a label.
- **Window:** Dash opens at the full height of your screen, and wider where the screen has room.
- **PRs:** A merged PR from a task in the project's own checkout no longer offers to archive it.
- **Editor:** The editor opens between Claude's terminal and the task sidebar, which stays at the window's edge.
- **Editor:** The editor opens wide enough for 95 columns where the window has room; your own width is kept after.
- **Editor:** Closing the last tab closes the editor.
- **Task sidebar:** ⌘⌥B folds only the sidebar beside the editor, and it stays hidden as the editor closes.
- **Task sidebar:** Details shows at the sidebar's width, beside an open editor.
- **Layout:** Dragging a sidebar's edge no longer stops partway through.
