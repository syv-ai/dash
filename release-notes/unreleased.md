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
- **Memory:** a project's "new memories" button opens an awake task or the project's page, never waking a task. Nothing to do.
- **Memory:** a project's page has a Memory view, where a memory opens in your own editor. Nothing to do.
- **Memory:** each memory shows its whole description and when it was last edited. Nothing to do.
- **Memory:** memories changed since you last looked say New. Nothing to do.
- **Memory:** the type headings stay in reach as you scroll; click one to go to its memories. Nothing to do.
- **Memory:** MEMORY.md's row shows how full it is, warns near the limit, and past it names what Claude doesn't see. Nothing to do.
- **Links:** A link to a file opens that file; one to a file that isn't there says so instead of opening an empty editor.
- **Editor:** "Show rendered preview" stays on: every Markdown file opens rendered until you turn it off, and a change still opens in its source.
