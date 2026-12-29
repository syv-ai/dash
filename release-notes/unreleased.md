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

- **App:** Dash's window closes sooner when you quit while your Mac is busy, most of all with many past sessions.
- **Windows:** a task's context comes back whole after a clear or compact, non-English characters too. Nothing to do.
- **Conversations:** a Claude you start inside a session, with `script` or tmux, no longer shows as the task's reply.
- **Conversations:** a live page you have clicked away from can no longer take the keyboard back by itself.
- **dashctl:** No command starts a task that was archived while it waited any more; it says so. Nothing to do.
- **dashctl:** `tasks restart --prompt` sends an earlier prompt Claude hadn't read along, or says it was dropped. Nothing to do.
- **dashctl:** A start that fails says when the prompt is kept for the next one, so it isn't sent twice. Nothing to do.
- **Tasks:** A prompt sent into a conversation is no longer lost when its session restarts or sleeps first. Nothing to do.
- **Tasks:** A prompt that waits because a session didn't start shows under the task, where you can drop it.
- **dashctl:** `tasks get` shows such a prompt as `pendingPrompt`, and `tasks drop-prompt` drops it.
- **Tasks:** Where a session didn't start, Restart session in the task menu starts it again.
- **dashctl:** `tasks get` gives a new task's Remote Control link seconds after its start, not a minute. Nothing to do.
- **Conversations:** Claude Code older than 2.1.333 no longer says that "dash-live" did not load.
- **Conversations:** a conversation you have left no longer stays in memory.
- **Conversations:** a conversation of thousands of messages opens at once, and no longer stalls with each new one.
- **Conversation:** what a mod shows in a pane stands over the message box, and its buttons can be pressed.
- **Settings:** The environment variables in Settings › Claude are now stored encrypted. Nothing to do.
- **Tasks:** A session that wakes right after Dash starts has your environment variables again. Nothing to do.
- **Notifications:** Dash no longer shows "Notifications enabled!" at every start, only as you turn them on.
- **System health:** on Windows it counts each task's memory, and archiving a task ends what it left. Nothing to do.
