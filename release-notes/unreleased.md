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

- **Sidebar:** Tasks a task created sit under it, and fold; folded, it shows the group's state and cost.
- **dashctl:** a task under a main task creates tasks beside it, which the main task's agent sees too.
- **Tasks:** Put a task under a main task from its menu or New task, and move it out again.
- **Tasks:** archiving or deleting a main task asks whether to archive the tasks under it too or move them out.
- **dashctl:** `tasks create --under <task-id>` puts a task under a main task (orchestrator only).
- **Tasks:** a new task under a main task can start from that task's branch: switch it on in New task.
- **Tasks:** a new task under a main task can start with a copy of that task's conversation.
- **Task sidebar:** it goes down to 240 px, its tabs turning to icons where their names don't fit.
- **Task sidebar:** Settings → Appearance can call Agent Context and add the session's context window to it.
- **Accounts:** Settings → Claude adds Claude accounts, each with a folder and a sign-in of its own.
- **Accounts:** choose one for the app, a project, a main task with those under it, or a task.
- **Accounts:** a task with a conversation stays on its account; pick a new task's in New task.
- **Usage:** Settings → Usage lists every account's limits; click a limit's circle to open it.
- **Usage:** the limits' circles are those of the open task's account, and an alert names its account.
- **System health:** what a search left running is listed by its name, no longer as `_`. Nothing to do.
