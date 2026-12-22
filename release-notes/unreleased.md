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

- **GitHub Enterprise:** Linking a task's branch to an issue and PR review calls reach your Enterprise host, not github.com.
- **Tasks:** A task no longer says it needs you after you answer No, nor turns to working under an open prompt.
- **Pull requests:** A PR a task opens is linked even when a later command in the same chain fails.
- **Search:** A failed search in History, Agent or Files now says why where its results would be, not "no matches".
- **Orchestrator:** A model, mode or effort change's restart confirm names the orchestrator, not "this task".
- **Projects:** Renaming a project no longer undoes a git repository Dash just found in its folder. Nothing to do.
- **Projects:** Setting up git from New task no longer undoes a rename made in Settings while the dialog was open. Nothing to do.
- **Task sidebar:** Overview, Threads and Details are in the Go menu and Go to… (O, R, D); the menu says PRs.
- **Task sidebar:** The Tasks view is named Issues on GitHub and Azure DevOps, so Tasks means only Dash's own.
- **Go to…:** I picks Issues, the view's new name.
- **Pull requests:** Dash says when some of an Azure DevOps PR's checks couldn't be read, and Fix CI works on the failures it did read.
- **Pull requests:** A PR badge's list shows each PR as a card with its state, and a Fix CI label on one whose checks fail.
- **Pull requests:** A PR badge whose checks went unread says they couldn't all be read, true whether some or none were.
- **Tasks:** A question or MCP form open beside a permission prompt keeps its task waiting until you answer both.
- **Tasks:** A working task no longer names the question you already answered.
- **Sidebar:** Going to a project overview and back no longer opens or folds the app sidebar; only you move it. Nothing to do.
- **Task sidebar:** Put on its rail by a narrow window, it comes back at its own width on a task reopened from the overview. Nothing to do.
- **Sidebar:** A task that opens with its editor shown no longer folds the app sidebar or resets the task sidebar's widths. Nothing to do.
