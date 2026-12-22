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

- **Sidebar:** Quit in a narrow window and reopened in a wide one, Dash gives the app sidebar back. Nothing to do.
- **Sidebar:** The app sidebar keeps one width on a project's page and its tasks, and after a restart. Nothing to do.
- **Sidebar:** Leaving a task right as its editor closes no longer strands the app sidebar on its rail. Nothing to do.
- **Sidebar:** Reopening a file right after closing the last tab no longer strands the app sidebar or widens the task sidebar. Nothing to do.
- **Sidebar:** Switching tasks right after clicking the task sidebar's rail no longer strands the app sidebar. Nothing to do.
- **Sidebar:** Double-clicking a sidebar's or the terminal drawer's edge resets it, also if Dash started with it hidden. Nothing to do.
