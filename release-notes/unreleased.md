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

- **New task:** the Claude account comes first, a card each with its limits; the button names the one picked.
- **Tasks:** a task's "…" menu, and "Switch account" in the palette, change its account until it has a conversation.
- **Details:** sections fold and their headings stay in reach; account and sidebar tabs come before pull requests.
- **Accounts:** Claude accounts have a page of their own in Settings: who each is, what is on it and where new tasks start.
- **Accounts:** Settings › Accounts lists every project with its account; pick another there, or Reset to follow the app's.
- **Accounts:** a picker lists each account once; the one you never named is called Main account until you rename it.
- **Usage:** with two or more accounts, the task sidebar can show a limit circle for every one: Settings › Accounts.
