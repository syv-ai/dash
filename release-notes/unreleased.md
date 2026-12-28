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

- **Conversation:** Settings → Conversation can show sessions in Dash's own interface instead of the terminal, as an early look.
- **Conversation:** Messages show their time, in larger text with more room between them, and code is highlighted.
- **Conversation:** A tool call shows whether it runs, completed or failed, and a Bash command unfolds a line per step.
- **Conversation:** Right-click a message to copy it, or to quote the text you selected in your next message.
- **Markdown:** Code blocks in PRs, issues and comments are highlighted, with a copy button on hover.
- **Conversation:** The message box lists `/` commands and `@` files, folders and agents, with the terminal's keys.
- **Conversation:** Claude's reply shows as it is written, and the subagents that run show under the message box.
- **Conversation:** Arrow keys work in every dialog Claude Code opens, and one that stays open says what your answer did.
- **Conversation:** The `/` list has what the session really has, MCP prompts and mods' commands among them.
- **Conversation:** Turning on Remote Control shows the session's link, with a button under it for its QR code.
- **Conversation:** A path to a file opens it in the editor, and each file a command changed shows its line counts.
- **Conversation:** The message box, what Claude Code asks and what a command printed are as wide as the text above.
- **Conversation:** Commands and `@` files stand out in the message box and in sent messages, where a file opens.
- **Conversation:** Scrolled up, a button jumps back to the end, where the conversation follows Claude again.
- **Conversation:** Messages, Claude's words as they are written, panels and lists fade in and out calmly.
- **Conversation:** `/btw` opens a side chat, also while Claude works, where you read the answer and ask more.
- **Conversation:** Arrow up and down in the message box go through your earlier messages, or take back a queued one.
- **Conversation:** Tool calls are quieter lines that open beside a rail, and what still runs shimmers.
- **Conversation:** Claude Code's dialogs read as lists: arrows, tabs, a search on `/`, and Back where Escape goes back.
- **Conversation:** Tool calls line up at the right edge, and a message under the pointer stands out.
- **Markdown:** Mermaid diagrams are drawn, open large, and say what width they need where there is too little.
- **Conversation:** The + in the message box attaches files and pictures from anywhere on your computer.
- **Conversation:** In a dialog, Tab switches tabs and ↑ reaches the search and the tabs, which show their counts.
- **Conversation:** An artifact's menu shows who can see it and when it changed, and opens it in the browser.
- **Conversation:** A tool call that completed turns its icon green, with no check mark beside it.
- **Conversation:** An open tool call closes from its foot too, and groups of tool calls have more room around them.
- **Conversation:** `/config` shows Claude Code's settings as switches and values, with a search over them.
- **Conversation:** Skills, plugins and other lists are rows to press, with no key hints and no field for keys.
- **Conversation:** A tool call that failed turns its icon red, with no alert mark beside it.
- **Conversation:** A form an MCP server asks you to fill in is worked with the mouse too, each field a row to press.
- **Usage:** Settings → Usage shows a year of activity, streaks, all-time totals and what drives your usage.
- **Conversation:** `/usage`, `/cost` and `/stats` open Dash's Usage page in Settings.
- **Conversation:** `/help` lists the message box's shortcuts.
- **Conversation:** `/context` shows what fills the context, part by part, and other commands' answers read as text.
- **Conversation:** What Claude asks leave for reads at a glance: a short question, then the command, change or plan.
- **Conversation:** Claude's questions show which are answered and which are to come, over the one asked now.
- **Tasks:** **Copy its conversation** is offered as soon as the main task has a session.
- **Conversation:** A task that began as a copy says where the copy ends, with a link to the task it came from.
- **Conversation:** Before its first message, a task that begins as a copy says whose conversation it starts with.
- **Conversation:** Claude's questions show what you answered, and a plan unfolds as it was approved.
- **Conversation:** In a low or narrow window, what Claude asks takes more room and its plan or change stays readable.
- **Conversation:** `/tasks`, `/model` and other lists that open while Claude works show, and no longer block it.
- **Conversation:** Scripts that run in the background show under the message box; press one to read or stop it.
- **Conversation:** Artifacts Claude made, or you attached, show under the message box by their title.
- **Conversation:** "Version untested" shows by the message box where Claude Code is newer than Dash was checked with.
- **Conversation:** A dialog Dash doesn't recognise has **Report this screen**: you see and edit the text first.
- **Conversation:** What you add as you let Claude run something shows as your message.
- **Settings:** In a narrow window a menu picks the page, so no setting is cut off.
- **Conversation:** Claude's questions mark what you chose; the arrows choose, and Enter or Next goes on.
- **Conversation:** Your own answer to a question is written right in its list, beside the others you pick.
- **Conversation:** `/tasks` lists what runs in the background with its kind and time, worked with the arrows.
- **Conversation:** An artifact that follows its page says "Live" on its own line, with no running script beside it.
- **Conversation:** The message box is as wide as a message's highlight, and its text lines up with Claude's.
- **Markdown:** Tables have more room around them, and a button to copy them.
- **Conversation:** A task's menu switches that task between the terminal and the conversation.
- **Conversation:** ↓ in an empty message box goes to what runs under it, where Enter opens a row.
- **Conversation:** `/resume` takes its Ctrl keys, and is searched as you type.
- **Conversation:** Closing a dialog without choosing anything leaves no message behind.
- **Conversation:** An artifact made in another session of the task shows its name, and a live one is green.
- **Conversation:** An artifact under the message box has a menu: open it, copy its link, or detach it.
- **Conversation:** Your messages show headings, quotes, lists, bold, italics and code as you mark them in Markdown.
- **Conversation:** Claude can put a small live page in its reply, such as a chart to explore or a form to fill in.
- **Conversation:** Such a page folds to its title, opens large, and starts again from a button.
- **Conversation:** There is more room to the left of the messages.
- **Markdown:** Code blocks and diagrams have more room above and below.
