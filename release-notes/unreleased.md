# Unreleased

User-visible changes since the last release, one line each: `- **Area:** what changed, and what the user does now.`
Each change that users see adds its line here in the same change; at release they become `release-notes/<version>.md`.

- **Azure DevOps:** on a system without a keychain, Dash no longer writes the personal access token to disk: it keeps it until Dash quits and says so when you connect, so enter it again after a restart; a token Dash can't read (saved by another Dash build or keychain) now asks to reconnect instead of reading as no connection. Project settings no longer shows a saved token, only that one is saved: leave the field blank to keep it.
