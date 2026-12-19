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

- **Terminals:** the selected terminal tab's highlight stays on its tab when the tab strip scrolls.
- **Task sidebar:** switching tasks mid-ease keeps the expanded width and closes an editor you were closing.
- **Tasks:** switching tasks answers sooner, as git now runs outside Dash's main process. Nothing to do.
- **Startup:** Dash opens without waiting for your login shell, reading it in the background after the first launch.
- **Pull requests:** new review comments offered to a task include PR comments and review summaries, not yours or bots'.
- **System health:** a task's tooltip shows its session's memory, and the health popover can sleep an idle heavy task.
- **Terminals and editor:** the cursor stops blinking 10 s after you type, freeing about 150 MB of graphics memory.
- **New project:** a template's generator stops with its window or a reload, and no longer sees your terminal's env.
