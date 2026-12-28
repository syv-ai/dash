# When Claude Code changed

The conversation view reads what Claude Code draws in screen-reader mode, what it writes to a session's transcript, and what Dash's mod posts from inside it. None of these has a stable format, so each is recorded from the real Claude Code, and a new version is compared with the recording.

You are here because of one of three things:

- **The issue "Claude Code's screens changed"**, which the daily workflow (`.github/workflows/claude-screens.yml`) opens when a new version records differently, twice in a row. It lists what changed, worst first. What differed only once is named in the run's log, with its first difference.
- **A report a person sent** with **Report this screen**, which holds the screen's text.
- **A drift report** in telemetry. It names a source, a kind and a version, never any text.

## The loop

You need a Mac, as Claude Code names keys by OS. No account is used.

1. Record on the new version, then write what Dash makes of it:

   ```sh
   pnpm parity --only <scenario> --claude <path to the new claude>
   pnpm parity:read
   ```

   To get a version without touching your own: `npm install --prefix <an empty folder> @anthropic-ai/claude-code@<version>`, and its path is `<that folder>/node_modules/.bin/claude`.

2. Read `git diff`. What Claude Code did is in the recording, what Dash made of it is in the file beside it:

   | Recorded             | Read by Dash as | Bad news in it                                                                                |
   | -------------------- | --------------- | --------------------------------------------------------------------------------------------- |
   | `*.screen.txt`       | `*.frame.txt`   | `"fidelity": "plain"`; `"to": "other"` in `asks`; a hint that lost its `does`                 |
   | `*.transcript.jsonl` | `*.entries.txt` | `"blocks": []` where a line said something; `"report": null`; answers, a plan or patches gone |
   | `dash-mod.post.txt`  | a test          | a field or a kind gone                                                                        |
   | `commands.txt`       | a test          | a command gone that Dash names (`pnpm test claudeContract` compares its table)                |

   A new wording that Dash still reads the same is no work: commit the recording.

3. Fix it where its words live. The view itself knows none of them (the lint rule `claude-words`):

   | What changed                                                      | File                                               |
   | ----------------------------------------------------------------- | -------------------------------------------------- |
   | The shape of a line: options, tabs, the message box, status lines | `grammar.ts`, and `parseScreen.ts` for their order |
   | What words mean: a permission prompt, a question, a hint, a value | the reader in `readers/` named after it            |
   | A key                                                             | `keys.ts`                                          |
   | How a paste or a picture shows                                    | `claudeContract/placeholders.ts`                   |
   | A line of the transcript                                          | `services/conversation/transcriptEntry.ts`         |
   | What `/context` says                                              | `readers/contextReport.ts`                         |
   | What a mod hears or may call                                      | `claude-mod/hooks/register.mjs`                    |

   Where a reader can't be sure, it shows all of Claude Code's lines. A plain panel can still be answered; a wrong reading misleads.

4. Do step 1 again without `--only`. A full run also writes `checkedVersion.ts`, which is what "Version untested" in the message box goes by. Commit the recordings, what is read from them and the fix together.

## A screen no scenario reaches

A report from a person, or a drift report, is often of a panel that was never recorded. Add a scenario that opens it to `scripts/parity/scenarios.mjs`, with a reply in `mockApi.mjs` if Claude has to do something first, and go through the loop. Mark the scenario `transcript: true` when its session writes a kind of line that no other has.

A panel that needs an account can't be recorded. Write its screen down by hand as `signed-in.<name>.screen.txt`, without anything of the person's, and run `pnpm parity:read`.

Before you commit a new recording, read it: nothing in it may name your machine or you. `normalise.mjs` and `transcript.mjs` hold the rules that take such things out, and a second run must give the same files.
