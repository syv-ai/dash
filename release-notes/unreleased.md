# Unreleased

User-visible changes since the last release, one line each: `- **Area:** what changed, and what the user does now.`
Each change that users see adds its line here in the same change; at release they become `release-notes/<version>.md`.

- **Azure DevOps:** on a system without a keychain, Dash no longer writes the personal access token to disk: it keeps it until Dash quits and says so when you connect, so enter it again after a restart; a token Dash can't read (saved by another Dash build or keychain) now asks to reconnect instead of reading as no connection. Project settings no longer shows a saved token, only that one is saved: leave the field blank to keep it.
- **Tasks:** a task's environment variable values are now encrypted with your system keychain (where there is none, Task settings says they're stored unencrypted), and Task settings, the Details tab and dashctl show their names only: to change a value, add the variable again under its name. A value Dash can't read (saved by another Dash build or on another machine) stops the session from starting and asks you to enter it again. `dashctl tasks configure --env KEY=VALUE` now sets that variable and keeps the task's others, and `--unset KEY` removes one; `tasks get` lists `envNames` instead of `env`.
