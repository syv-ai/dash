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

- **Issues:** Cards show label and state colours, linked PRs, who opened them and when, and unfold smoothly.
- **Issues:** The list pages through all open issues or work items, no longer only the newest 20.
- **Issues:** Filter the list by state, assignee, author, label or type; each project keeps its filters.
- **Issues:** An Azure DevOps search by title finds open work items only, unless the state filter says otherwise.
- **Tasks:** A restart keeps the files in the session's scratchpad, a fresh conversation's too. Nothing to do.
- **Usage:** The session context's tooltip says how much of it is read from cache, written to it, or neither.
- **Usage:** That tooltip's Tokens, and `context.used` in `dashctl`, no longer count the last output. Nothing to do.
- **Project settings:** set your own auto-compact window for a project's tasks, under Just for you.
- **Task sidebar:** hide the tabs you don't use: in Settings → Appearance, Project settings or a task's Details.
