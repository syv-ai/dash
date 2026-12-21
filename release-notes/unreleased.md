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

- **PRs:** A PR card's "You reviewed it 4 minutes ago" line now ages while it is on screen. Nothing to do.
- **Tasks:** A tool call that writes a large file no longer leaves the task looking busy.
- **Azure DevOps:** A PR whose checks can't be read says so on its badge and in Fix CI, rather than showing none.
- **Pull requests:** A PR a task opens on another branch or worktree shows with the task; unlink it in Details.
- **Tasks:** `dashctl tasks create` and `tasks link` take `--issue <url>` on a GitHub Enterprise project too.
- **Orchestrator:** A session at the sidebar's foot sees and steers every task; turn it off in Settings → Claude.
- **Orchestrator:** Settings → Claude → Orchestrator sets its model, mode, role prompt, arguments and sleep, and shows its command.
- **Projects:** Opening another project no longer leaves the task you were in on screen; its overview shows.
- **New task:** Work item search stays in the project, finds titles with æ, ø, å or quotes, and leaves Done items out.
- **Tasks:** The task sidebar's Tasks tab lists GitHub issues or Azure DevOps work items, to read, link or prompt with.
- **Prompts:** Notes, review threads and issues wait while a session asks you something; its toast can type them anyway.
- **New task:** Issue search asks you to sign gh in or reconnect Azure DevOps, rather than failing with a raw error.
- **Tasks:** A linked work item's text reaches Claude as Markdown; one Azure DevOps can't read links by title alone.
