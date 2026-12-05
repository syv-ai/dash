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

- **Context:** A session that enters another worktree keeps showing its context on the task it started in.
- **Sessions:** A `claude` you start yourself in a task's folder keeps your status line and never moves the task's.
- **Sessions:** Dash no longer writes its hooks into a folder's `.claude/settings.local.json`.
- **Sessions:** After this update each running session restarts once in place, between turns.
- **Sessions:** An item linked to a running task joins its context at the session's next restart.
- **Tokens:** A task's totals count its own sessions only, and follow one into another worktree.
