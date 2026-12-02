# Unreleased

User-visible changes since the last release, one line each: `- **Area:** what changed, and what the user does now.`
Each change that users see adds its line here in the same change; at release the cut-release skill (`.claude/skills/cut-release`) turns them into `release-notes/<version>.md`.
Keep a line short: one or two plain sentences, the detail left to the code and its PR.

A `release-notes/<version>.md` is what the What's-new dialog shows, and the GitHub release:

- Front matter: `headline:` (required, one line, at most 60 characters) and `scene:` (optional, a name in `SCENES`, `src/renderer/features/notifications/releaseNotes.ts`; left out, the dialog draws the version).
- A summary: one paragraph before the first heading, at most 3 sentences and 280 characters.
- `## What you do now`: only bullets, `- **Area:** text`, each text one sentence of at most 90 characters, the action the user takes. No bullets, or no section, when there is nothing to do.
- `## What changed`: free Markdown, for the GitHub release only; the app doesn't show it.

Lengths count the text as shown, without inline code's backticks. `releaseNotes.test.ts` fails on a file that breaks any of these.

- **Azure DevOps:** on a system without a keychain, Dash no longer writes the personal access token to disk: it keeps it until Dash quits and says so when you connect, so enter it again after a restart; a token Dash can't read (saved by another Dash build or keychain) now asks to reconnect instead of reading as no connection. Project settings no longer shows a saved token, only that one is saved: leave the field blank to keep it.
- **Tasks:** a task's environment variable values are now encrypted with your system keychain (where there is none, Task settings says they're stored unencrypted), and Task settings, the Details tab and dashctl show their names only: to change a value, add the variable again under its name. A value Dash can't read (saved by another Dash build or on another machine) stops the session from starting and asks you to enter it again. `dashctl tasks configure --env KEY=VALUE` now sets that variable and keeps the task's others, `--unset KEY` removes one, and `--env ''` with assignments replaces them all; `tasks get` lists `envNames` instead of `env`. While a session runs, its settings file (`task-settings/<task>.json`, readable by you only) still holds the values in plain text, as Claude Code needs them.
- **Azure DevOps:** Dash now signs in through the Azure CLI, as it does through `gh` for GitHub: with `az login` done, a project on dev.azure.com shows its pull requests and work items with nothing to set up. Signed out, or without the Azure CLI, its Pull requests tab, task header and task details offer `az login --tenant <your organization's tenant> --allow-no-subscriptions` to copy (or where to install it), Check again, and Use a token instead. A personal access token saved for the project still wins; remove it in Project settings to use the Azure CLI.
- **Updates:** the What's-new dialog now leads with the release's headline and a short summary, lists what you do by area, and links the full notes on GitHub. Nothing to do.
- **Accessibility:** every clickable card, row and in-text action is now a real button, so screen readers announce it as one: a task card and a PR card press on Tab and Enter through their title, which rings the whole card, and a note in the review tray through its text. A screen reader now reads the highlighted @mention or /command as you move through the list, and a field's ⓘ is its own button rather than part of the field's name.
- **Commit:** when "Stage n fixes & retry" can't stage a hook's fixes (a locked index, say), a toast now says why and Dash doesn't commit again without them; press it again once git is free.
- **Git:** when a fetch, push or clone fails, Dash now says why and what to do: an expired Azure DevOps SSH key (with the page to replace it), a refused sign-in or access, a push that's behind, a timeout, no network. Nothing to do.
- **Links:** a link to another app (VS Code, Slack, Linear, Figma and the like) in a terminal, the editor, Markdown or a preview now opens it after Dash asks, naming the app. Tick "Don't ask again" to skip the question for that kind of link.
- **Links:** an editor link (`vscode://file/…`), or a terminal's `file:` link, to a file in the current task opens in Dash's editor at its line. A file outside the task asks before it opens; programs and scripts are only shown in the file manager.
- **Links:** Settings › Links is where you add your own link types, and see and undo each "Don't ask again". Script, network-share and Windows system links never open and can't be added.
- **Links:** `mailto:` links in Markdown now open your mail app. Nothing to do.
- **Terminal:** app and file links are clickable, OSC 8 ones too; one whose text names another place asks first. Nothing to do.
- **Projects:** switching projects no longer fetches from the remote or repacks the repo's refs; New task still fetches when it opens, showing the branches already known meanwhile. Nothing to do.
- **Tasks:** switching tasks no longer slides the panels: the new task's layout is there at once. Opening or closing the editor, ⌘B and ⌘⌥B still glide. Nothing to do.
- **Window:** on macOS, a window reopened from the Dock keeps the Claude Code update banner current and ends its terminals when closed, like the first one. Clicking a task's desktop notification shows a hidden Dash window too. A task's token totals no longer lag a turn behind. Nothing to do.
- **Ports:** after a restart, an edit to a task's `.dash/ports.json` is picked up again without opening the Ports drawer first. Nothing to do.
- **Tasks:** a task whose creation fails after its worktree was made no longer leaves the worktree or the branch Dash made behind. Nothing to do.
- **Editor:** the first HTML or Markdown preview after Dash starts no longer stays blank, with links that don't open. A commit you were viewing stays open after a restart when git is briefly slow to list it, instead of falling back to the working tree. Nothing to do.
- **Ports:** on Windows, a service's run, stop and logs commands now run in cmd, and Stop without a stop command ends what listens on the port with every process under it; it leaves Docker's and WSL's port proxies alone and asks for a stop command instead. Stop now ends only the process listening on the port, never a client of it such as your browser. Nothing to do.
- **Git:** on Windows, cancelling a commit now stops its pre-commit hooks too, and shows as cancelled. Nothing to do.
- **Projects:** quitting Dash now stops a project generator still running from New project, instead of leaving it behind. Nothing to do.
- **Terminal:** a task's terminal now holds GPU memory only while it's on screen, so Dash uses about 150 MB less of it with several tasks open. Nothing to do.
- **Editor:** "Open in editor" now runs `$VISUAL` or `$EDITOR` as your shell would, arguments included (`code --wait`, say), instead of failing, and passes over a terminal editor such as vim for Cursor, VS Code or Zed. Nothing to do.
- **Startup:** started from the Dock, Finder or a desktop launcher, Dash now takes PATH and `$VISUAL` from your own login shell (bash and fish too, and on Linux), ahead of the system's PATH; started from a terminal, it keeps that terminal's. Nothing to do.
- **Windows:** New project accepts a folder path like `C:\code\app`, and a task's file opened from a link or a go-to-definition opens in its editor. Nothing to do.
- **PR review:** a write the PR refuses (a reply, a resolve, a reaction, Finish review) now says why in the same words everywhere (a pending review on GitHub included), and Finish review says your drafts are kept. Nothing to do.
- **Commit:** on Windows and Linux, Ctrl+Enter in the commit message now commits, and the hint shows Ctrl+↵ instead of ⌘↵. Nothing to do.
- **Comments:** on Windows and Linux, a note's and a reply's hints now show Ctrl+↵ and Ctrl+Shift+↵; on macOS only ⌘↵ submits. Nothing to do.
- **Terminal:** when a terminal can't start for a native-module error, it now says to reinstall Dash instead of naming a developer command. Nothing to do.
- **Git:** the task header's branch now links to the branch it tracks on origin, as Details does, and Copy branch copies the branch the task is on now, not the one it was made on. A failed add to .gitignore now says why, and the commit graph shows ages as History does (`3d`). Nothing to do.
- **Projects:** Project settings and `dashctl projects configure` no longer replace a `.dash/config.json` or `config.local.json` that isn't valid JSON with defaults: Project settings says what's wrong with the file and won't save until you fix it.
- **Projects:** when a rename, a service's Run, Stop or Logs, or opening a port in the browser fails, a toast now says why instead of nothing happening, and the Agent tab says why it couldn't read the scratchpad instead of showing none. Nothing to do.
- **Projects:** the project page's remote opens the repository's page for an SSH remote (`git@github.com:…`) too, and the hint under "No tasks yet" shows your own New task shortcut (Ctrl+N off a Mac). Nothing to do.
- **Memory:** when revealing the memory folder or deleting a memory fails, the toast now says why under the title. Nothing to do.
- **Editor:** saving a file now keeps its permissions, so a script you edit in Dash stays executable and git no longer shows a mode change. Nothing to do.
- **Projects:** a task's state reads the same on the project page, the sidebar and the project rows: a failed task's dot gives Claude Code's own reason, the counts say "needs you", "failed", "working" and "idle", and a dragged project or task stays where you drop it anywhere in the list, while Esc puts it back. Nothing to do.
- **Tasks:** renaming a task, or changing its mode or model, no longer drops the issues or work items `dashctl tasks link` linked to it meanwhile. Nothing to do.
- **Comments:** a double click on a comment or a PR draft no longer opens it for editing; use its Edit button.
- **Files:** a file row's copy button now shows a check once the path is copied, as every copy button does, instead of a toast. Nothing to do.
- **Usage:** the usage row's labels (Session, 5-hour, Weekly, Pace) now read as labels, set apart from the reset time under them. Nothing to do.
- **Look:** errors now read in the text's own colour after a red mark, with no red text, tint or button beside them; the commit popover's Dismiss is a plain ✕. Ahead, behind and unpushed counts, the saved flash and a finished wizard's check are neutral, and a plain shell's tab dot is grey: green is kept for a running service and a diff's added lines. Nothing to do.
- **Terminal:** a wizard you haven't opened yet shows the blue unseen dot on its tab and on the folded terminal bar, which no longer turns amber. Settings › Usage's meters stay plain until a limit nears, like a task's context. Nothing to do.
