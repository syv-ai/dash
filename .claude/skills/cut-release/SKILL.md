---
name: cut-release
description: Cuts a Dash release on local main: turns release-notes/unreleased.md into release-notes/<version>.md, empties unreleased.md back to its header, and bumps package.json, in one commit. Use when the user asks to cut, prepare or bump a release or version, or to write the release notes, before they push main. Never pushes.
---

# Cut a release

One push to main is one release: CI tags `v<package.json version>` and refuses a version already tagged, and the What's-new dialog shows `release-notes/<version>.md` the first time the new build launches. So the notes, the emptied `unreleased.md` and the bump land in **one commit**, and the user pushes it. You never push.

A release that reaches main as a pull request is cut on its branch, as its last commit: the pull request's `version-check` fails without the notes file, and the merge is the push.

A stack of pull requests reaches main as one release: cut it on the top branch, as its last commit, and land the stack on main in one push (merge each pull request into the branch below it, top down, ending with the bottom one into main; or retarget the top one to main and merge it alone). Merged one by one into main, every pull request but the top one fails `version-check`.

## 1. Pick the version

Read `package.json`'s `version` and the lines in `release-notes/unreleased.md` (below its header). Propose the next version: minor (`0.25.0` → `0.26.0`) by default, patch only for a release of fixes alone. The user confirms it.

If `release-notes/<version>.md` already exists (drafted earlier), build on it: keep what it says, add what `unreleased.md` has since, and drop nothing without asking.

## 2. Write `release-notes/<version>.md`

The format is in `unreleased.md`'s header, and `src/renderer/features/notifications/__tests__/releaseNotes.test.ts` is the contract (its length limits and the parser's rules win over anything here). In short:

```markdown
---
headline: <one line, at most 60 characters: what this release is about>
scene: <optional, a name in SCENES in src/renderer/features/notifications/releaseNotes.ts>
---

<Summary: one paragraph, at most 3 sentences and 280 characters.>

## What you do now

- **<Area>:** <one sentence, at most 90 characters: the action the user takes>.

## What changed

<Free Markdown for the GitHub release; the app doesn't show it.>
```

- **What you do now** takes only the lines that ask something of the user (those without "Nothing to do."), each cut to one sentence of the action. A longer explanation goes under What changed (a `### Steps in full` subsection) and the bullet says "see the full notes". No bullets, or no section, when nothing is asked.
- **What changed** holds every `unreleased.md` line, grouped by area under `###` headings, merged where two lines say the same thing about one area, newest wording kept. Each line stays one short sentence (at most 120 characters, as `unreleased.md` asks): cut it further where it can lose words without losing the change. A line's indented steps go under `### Steps in full`.
- The headline and summary name what users will notice most, in plain words. No TODO anywhere (the test fails on it).

## 3. Empty `unreleased.md`

Keep everything above the first `- **` line (the header and the format rules), and remove every change line.

## 4. Bump `package.json`

Set `version` to the new version. Nothing else changes there.

## 5. Check and commit

```sh
pnpm test src/renderer/features/notifications
pnpm verify
```

Both must pass. Then one commit, `Release <version>`, holding exactly the new notes file, `unreleased.md` and `package.json`.

Tell the user the commit is ready to push. CI builds it, tags `v<version>` and creates the GitHub release with the notes file (front matter stripped) as its body.
