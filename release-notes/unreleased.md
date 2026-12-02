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

- **Azure DevOps:** with `az login` done, a project on dev.azure.com now shows its pull requests and work items with nothing to set up, as `gh` does for GitHub. Signed out or without the Azure CLI, Dash offers the `az login` command to copy (or where to install it) and Use a token instead; a token saved in Project settings still wins, so remove it to use the Azure CLI.
- **Azure DevOps:** without a system keychain, Dash keeps your personal access token in memory only and says so, so enter it again after a restart; a token Dash can't read now asks you to reconnect. Project settings shows only that a token is saved: leave the field blank to keep it.
- **Tasks:** a task's environment variable values are now encrypted with your system keychain (without one they're stored unencrypted, and Task settings says so), and Dash shows only their names, so to change a value, add the variable again. A value Dash can't read stops the session from starting and asks you to enter it again; while a session runs, its settings file, readable by you only, still holds the values in plain text for Claude Code.
- **dashctl:** `tasks configure --env KEY=VALUE` now keeps the task's other variables (`--unset KEY` removes one, `--env ''` clears them first), and `tasks get` lists `envNames` instead of `env`. Update scripts that read `env`.
- **Updates:** the What's-new dialog now leads with the release's headline and a short summary, lists what you do by area, and links the full notes on GitHub. Nothing to do.
- **Accessibility:** every clickable card, row and in-text action, and a field's ⓘ, is now a real button that screen readers announce, and a card takes Tab and Enter through its title. Screen readers also read the highlighted @mention or /command as you move through the list. Nothing to do.
- **Commit:** when "Stage n fixes & retry" can't stage a hook's fixes (a locked index, say), a toast now says why and Dash doesn't commit again without them; press it again once git is free.
- **Git:** when a fetch, push or clone fails, Dash now says why and what to do: an expired Azure DevOps SSH key (with the page to replace it), a refused sign-in or access, a push that's behind, a timeout, no network. Nothing to do.
- **Links:** a link to another app (VS Code, Slack, Linear, Figma and the like) in a terminal, the editor, Markdown or a preview now opens it after Dash asks, naming the app, and a `mailto:` link in Markdown opens your mail app. Tick "Don't ask again" to skip the question for that kind of link; Settings › Links undoes that and adds your own link types (script, network-share and Windows system links never open and can't be added).
- **Links:** a terminal's app and file links are clickable, OSC 8 ones too, and one whose text names another place asks first. An editor link (`vscode://file/…`) or `file:` link to a file in the task opens in Dash's editor at its line; a file outside the task asks first, and programs and scripts are only shown in the file manager. Nothing to do.
- **Projects:** switching projects no longer fetches from the remote or repacks the repo's refs; New task still fetches when it opens, showing the branches already known meanwhile. Nothing to do.
- **Tasks:** switching tasks no longer slides the panels: the new task's layout is there at once. Opening or closing the editor, ⌘B and ⌘⌥B still glide. Nothing to do.
- **Window:** on macOS, a window reopened from the Dock keeps the Claude Code update banner current and ends its terminals when closed, like the first one. Nothing to do.
- **Notifications:** clicking a task's desktop notification now shows a hidden Dash window too. Nothing to do.
- **Ports:** after a restart, an edit to a task's `.dash/ports.json` is picked up again without opening the Ports drawer first. Nothing to do.
- **Tasks:** a task whose creation fails after its worktree was made no longer leaves the worktree or the branch Dash made behind. Nothing to do.
- **Editor:** the first HTML or Markdown preview after Dash starts no longer stays blank, with links that don't open. A commit you were viewing stays open after a restart when git is briefly slow to list it, instead of falling back to the working tree. Nothing to do.
- **Ports:** Stop now ends only the process listening on the port, never a client of it such as your browser. On Windows, a service's commands run in cmd, and Stop without a stop command ends the listener and every process under it, leaving Docker's and WSL's port proxies alone and asking for a stop command instead. Nothing to do.
- **Git:** on Windows, cancelling a commit now stops its pre-commit hooks too, and shows as cancelled. Nothing to do.
- **Projects:** quitting Dash now stops a project generator still running from New project, instead of leaving it behind. Nothing to do.
- **Terminal:** a task's terminal now holds GPU memory only while it's on screen, so Dash uses about 150 MB less of it with several tasks open. Nothing to do.
- **Editor:** "Open in editor" now runs `$VISUAL` or `$EDITOR` as your shell would, arguments included (`code --wait`, say), instead of failing, and passes over a terminal editor such as vim for Cursor, VS Code or Zed. Nothing to do.
- **Startup:** started from the Dock, Finder or a desktop launcher, Dash now takes PATH and `$VISUAL` from your own login shell (bash and fish too, and on Linux), ahead of the system's PATH; started from a terminal, it keeps that terminal's. Nothing to do.
- **Projects:** on Windows, New project accepts a folder path like `C:\code\app`. Nothing to do.
- **Editor:** on Windows, a task's file opened from a link or a go-to-definition opens in its editor. Nothing to do.
- **PR review:** a write the PR refuses (a reply, a resolve, a reaction, Finish review) now says why in the same words everywhere (a pending review on GitHub included), and Finish review says your drafts are kept. Nothing to do.
- **Keyboard:** on Windows and Linux, Ctrl+Enter in the commit message now commits and its hint shows Ctrl+↵, and the note and reply hints show Ctrl+↵ and Ctrl+Shift+↵ (Send now). On macOS, only ⌘↵ submits a note or a reply. Nothing to do.
- **Terminal:** when a terminal can't start for a native-module error, it now says to reinstall Dash instead of naming a developer command. Nothing to do.
- **Git:** the task header's branch now links to the branch it tracks on origin, as Details does, and Copy branch copies the branch the task is on now, not the one it was made on. A failed add to .gitignore now says why, and the commit graph shows ages as History does (`3d`). Nothing to do.
- **Projects:** Project settings and `dashctl projects configure` no longer replace a `.dash/config.json` or `config.local.json` that isn't valid JSON with defaults: Project settings says what's wrong with the file and won't save until you fix it.
- **Projects:** a failed rename now says why in a toast instead of nothing happening. Nothing to do.
- **Ports:** when a service's Run, Stop or Logs, or opening a port in the browser, fails, a toast now says why instead of nothing happening. Nothing to do.
- **Agent:** the Agent tab says why it couldn't read the scratchpad instead of showing none. Nothing to do.
- **Projects:** the project page's remote opens the repository's page for an SSH remote (`git@github.com:…`) too, and the hint under "No tasks yet" shows your own New task shortcut (Ctrl+N off a Mac). Nothing to do.
- **Memory:** when revealing the memory folder or deleting a memory fails, the toast now says why under the title. Nothing to do.
- **Editor:** saving a file now keeps its permissions, so a script you edit in Dash stays executable and git no longer shows a mode change. Nothing to do.
- **Projects:** a task's state reads the same on the project page, the sidebar and the project rows: a failed task's dot gives Claude Code's own reason, and the counts say "needs you", "failed", "working" and "idle". A dragged project or task stays where you drop it anywhere in the list, and Esc puts it back. Nothing to do.
- **Tasks:** renaming a task, or changing its mode or model, no longer drops the issues or work items `dashctl tasks link` linked to it meanwhile. Nothing to do.
- **Comments:** a double click on a comment or a PR draft no longer opens it for editing; use its Edit button.
- **Files:** a file row's copy button now shows a check once the path is copied, as every copy button does, instead of a toast. Nothing to do.
- **Usage:** the usage row's labels (Session, 5-hour, Weekly, Pace) now read as labels, set apart from the reset time, and Settings › Usage's meters stay plain until a limit nears, like a task's context. A task's token totals no longer lag a turn behind. Nothing to do.
- **Look:** errors now read in the text's own colour after one red mark, and ahead, behind and unpushed counts, saved and finished marks and a plain shell's tab dot are neutral. Green stays for a running service and a diff's added lines. Nothing to do.
- **Terminal:** find marks follow the terminal's own colour theme and read more clearly. Nothing to do.
- **Tasks:** when an archive or restore fails, a toast now says why instead of nothing happening. Failure toasts for tasks, projects, sessions and updates also link the page with the fix when there is one. Nothing to do.
- **Keyboard:** Previous task (⌘⇧J) from a task left out of the rotation now goes to the last task, not the one before it. Nothing to do.
- **History:** a file renamed in a commit now shows as one renamed row with its old path, instead of a deleted file and an added one. Nothing to do.
- **Ports:** running, stopping or showing the logs of a service that's gone, or of a task Dash no longer has, now says "Couldn't find" it, naming the service rather than an id. Nothing to do.
- **Tasks:** a task's state now reads the same everywhere: its dot's tooltip, the sidebar, the rail, the finder and the Details tab all say Needs you, Failed, Working, Done, Idle or Sleeping, with any detail after it ("Needs you: Approve Bash"). Nothing to do.
