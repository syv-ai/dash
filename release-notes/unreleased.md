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

- **Keyboard:** ⌘W (Ctrl+W on Windows/Linux) closes an editor or shell tab, never the window; Close Window is ⌘⇧W.
- **Keyboard:** On Windows/Linux, plain Ctrl shortcuts act only outside the terminal, so they always reach Claude Code.
- **Keyboard:** Enter on a file moves into the editor and Esc returns to its row; each task reopens in the pane you left.
- **Keyboard:** Esc closes what's open first (a hover, suggestions, find, a menu), and only then goes back.
- **Keyboard:** Every list takes the same keys: Space previews, Enter opens, typing jumps to a row; ⌘↵ stages a file.
- **Keyboard:** F6 walks the panes, and ⌘\` goes to the terminal and back.
- **Keyboard:** ⌘⇧[ and ] step the editor's tabs, and ⌘⇧T reopens the tab closed last.
- **Keyboard:** ⌘E (Ctrl+Shift+E) opens Go to…: a letter picks a pane, a view or a note to open with its menu; one not there is greyed.
- **Keyboard:** `⌘.` (`Ctrl+.`) in the editor writes a note on those lines, or opens the menu of the note already there.
- **Keyboard:** ↓ or ↑ from the line beside a note or PR thread stops on it; Enter opens its menu, Esc goes back to the code.
- **Keyboard:** In a note's box Shift+Tab switches note and comment; ⌥F9 steps through notes in every view.
- **Keyboard:** Send notes in the palette opens your notes to the agent with Send all ready for Enter.
- **Keyboard:** Holding Ctrl+Tab lists your tasks and switches when you release Ctrl, to the one highlighted.
- **Keyboard:** ⌘K finds tasks, > in it runs any command, and ⌘P opens a file by name (Ctrl+Shift+P and Ctrl+Shift+O in a terminal).
- **Keyboard:** Hold ⌥ (Ctrl on Windows/Linux) to see the shortcut of every button on screen.
- **Keyboard:** Shortcuts show in tooltips and the new Go menu, and Settings lists every command and flags clashes.
- **Keyboard:** Settings also lists the keys every list takes and the ones the terminal and editor keep for themselves.
- **Keyboard:** The row the arrows are on in a list shows a soft blue backdrop instead of an outline.
- **Tooltips:** Every hover tip is one card in Dash's look, its facts as lines; a cut-off line shows in full only when cut.
- **Editor:** A file opened from the sidebar just after closing the last tab now stays open, rather than the editor closing.
- **Notes:** Note and comment cards are wider, and a note's box says "Send to agent" and offers only what it can be.
- **Tasks:** After a model change the header shows the new model, not the old one.
- **Keyboard:** The focus ring is calmer, and no longer cut off on terminal tabs, links in Settings or task details.
- **Tasks:** The header says "API" beside the model when a session is billed per token rather than your subscription.
