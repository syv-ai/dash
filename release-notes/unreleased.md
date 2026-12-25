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

- **Tabs:** a tab picked from a menu, or while a menu or dialog is open, keeps its selected mark. Nothing to do.
- **Tasks:** On a custom Azure DevOps process, New task lists the same open work items as the Issues tab. Nothing to do.
- **dashctl:** `dashctl show` keeps its file in front when a commit was picked with the editor closed. Nothing to do.
- **Pull requests:** A PR card folds its description out and back in, as the other cards do. Nothing to do.
- **Tasks:** On Windows, a task shows as working once you send a prompt (needs curl 8.3, as in Git for Windows 2.43).
- **Terminal:** On Windows, a file's full path (`C:\x\a.ts` or `C:/x/a.ts`) is a link that opens it.
- **Folds:** a section's content fills the space it opens, with no empty band under it on the way. Nothing to do.
- **Editor:** Close tab works right after you step from a rendered file to a code file. Nothing to do.
- **GitHub:** When `gh` can't reach your repository, `dashctl` and PR views give its reason, not a login or another host.
- **Tasks:** A toast says why a new task's branch couldn't be linked to its GitHub issue. Nothing to do.
- **Memories:** A memory's card says when it was added, for those added from now on. Nothing to do.
- **Tasks:** On Windows, deleting a task also deletes its branch and git's worktree entry.
- **Tasks:** On Windows, a task's folder counts as trusted once you have trusted its project in Claude Code.
- **Sessions:** A restart keeps a scratchpad with Electron in it, and deleting its task clears those files. Nothing to do.
- **Privacy:** Error reports no longer hold any message text, only what failed and where in Dash. Nothing to do.
