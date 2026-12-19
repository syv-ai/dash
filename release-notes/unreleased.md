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

- **Tasks:** sleeping tasks are listed by their latest activity, the most recent at the top.
- **Usage:** after /clear the Session ring and a task's context read 0%, not "—".
- **Settings:** the dialog fits its pages, with no blank band right of them.
- **Window:** the window narrows to about a quarter of a laptop screen; sidebars go to their rails and come back as it widens.
- **Remote control:** a green globe in the task header shows the session is reachable, also after a `/rc` you type.
- **Sessions:** A task whose context usage never showed (its session started by an older Dash) now shows it.
- **Notes:** comment on a whole file from the editor's header or right-click menu; it sends and posts like a line note.
- **Task sidebar:** Files has a search box (⌘F) that finds files by name.
- **Task sidebar:** Files has a search box (⌘F) that finds files by name and by the text in them.
- **Task sidebar:** Files and History have a search box (⌘F) that finds files by name and text, commits by message.
- **Task sidebar:** Files and History have a search box (⌘F) that finds files by name and text, commits by message or diff.
- **Task sidebar:** Files, History and Agent have a search box (⌘F) that finds names and content.
- **Task sidebar:** Files, History, Agent and PRs have a search box (⌘F) that finds names and content.
