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

- **Commit panel:** On Windows, cancelling a commit no longer hangs when a hook left something running. Nothing to do.
- **Tasks:** On Windows, deleting a task no longer empties a folder its worktree links to. Nothing to do.
- **Tasks:** Deleting a task whose session is already gone no longer warns that the session may still run.
- **Issues:** The Type filter says why the work item types couldn't be read, and reads them again as the filters open.
- **Task sidebar:** A change of a task's tabs that can't be saved shows what is saved again, quick changes in a row too.
- **Sessions:** A restart that fails says why, whoever asked for it, and an open terminal says the session is stopped.
