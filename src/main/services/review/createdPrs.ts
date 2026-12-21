import { samePr, type PrRef } from '@shared/pr';
import { isAdoRepoOf, parseAdoRemote, prOfRemote } from '@shared/urls';

/** A finished tool call, as a PostToolUse hook tells it. */
export interface ToolCall {
  name: string;
  input: unknown;
  response: unknown;
}

/** A PR a call opened: `pr` when it is of the repository origin points at;
 *  else, for a GitHub PR URL, `url` with `pr` null, which may still be of the
 *  repository gh resolves for a fork checkout (`prOfCheckout`). */
export type CreatedPr = { pr: PrRef; url: string | null } | { pr: null; url: string };

/** The tools that run a shell command, each with it in `command`. */
const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);

/** Where a command starts: the line's start, or after `&&`, `||`, `;`, `|`,
 *  a newline or `(`, then any `NAME=value` env assignments. */
const SEGMENT_START = String.raw`(?:^|&&|\|\||[;|\n(])\s*(?:[A-Za-z_]\w*=(?:'[^']*'|"[^"]*"|\S*)\s+)*`;

/** Global flags between a CLI and its command (`gh -R o/r`, `az --only-show-errors`). */
const flags = (next: string) =>
  String.raw`(?:\s+-{1,2}[A-Za-z][\w-]*(?:=\S+|\s+(?!${next}\b)[^\s-]\S*)?)*`;

/** A command that opens a PR, `gh` or `az` with what follows it up to the
 *  next command, to tell a `--dry-run`. */
const OPENS_PR = new RegExp(
  String.raw`${SEGMENT_START}(gh${flags('pr')}\s+pr\s+create|az${flags('repos')}\s+repos\s+pr\s+create)\b([^;&|\n)]*)`,
  'g',
);

/** A line that is a GitHub PR's web URL and nothing else, as gh prints it. */
const PR_URL_LINE = /^https?:\/\/[^\s/]+\/[^\s/]+\/[^\s/]+\/pull\/[1-9]\d*$/;

/** The CLIs whose `pr create` the command runs, but for a `--dry-run`. */
function openers(call: ToolCall): Set<'gh' | 'az'> {
  const command = (call.input as { command?: unknown } | null)?.command;
  const found = new Set<'gh' | 'az'>();
  if (!SHELL_TOOLS.has(call.name) || typeof command !== 'string') return found;
  for (const [, opener, rest] of command.matchAll(OPENS_PR)) {
    if (!/(?:^|\s)--dry-run\b/.test(rest ?? '')) found.add(opener!.startsWith('gh') ? 'gh' : 'az');
  }
  return found;
}

/** Whether the call ran a shell command that opens a PR (`gh pr create`,
 *  `az repos pr create`, not a `--dry-run`) as one of its commands. */
export function opensPr(call: ToolCall): boolean {
  return openers(call).size > 0;
}

/** Every string in the response, whatever its shape (Bash's `stdout` and
 *  `stderr`, a plain string), as output text. */
function* texts(value: unknown, depth = 0): Generator<string> {
  if (typeof value === 'string') yield value;
  else if (value && typeof value === 'object' && depth < 4) {
    for (const v of Object.values(value)) yield* texts(v, depth + 1);
  }
}

/** The JSON objects in output text that start a line at its first column,
 *  as az prints its answer, whatever other output comes before or after. */
function* jsonObjects(text: string): Generator<Record<string, unknown>> {
  const lines = text.split('\n');
  for (let start = 0; start < lines.length; start++) {
    if (!lines[start]!.startsWith('{')) continue;
    for (let end = start; end < lines.length; end++) {
      if (end > start && !/^\}\s*$/.test(lines[end]!)) continue;
      try {
        const value: unknown = JSON.parse(lines.slice(start, end + 1).join('\n'));
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          yield value as Record<string, unknown>;
          start = end;
          break;
        }
      } catch {
        // Not the object's end yet, or not JSON at all.
      }
    }
  }
}

/** `az repos pr create`'s PR, read off its answer's top-level fields only,
 *  when it is of the repository `remote` points at. */
function azPrOf(answer: Record<string, unknown>, remote: string): PrRef | null {
  const number = answer.pullRequestId;
  const repo = answer.repository as
    | { name?: unknown; url?: unknown; project?: { name?: unknown } }
    | undefined;
  if (typeof number !== 'number' || !Number.isInteger(number) || number < 1) return null;
  const text = (v: unknown) => (typeof v === 'string' ? v : undefined);
  // Its API url names the project by id, so only the organization is read off it.
  const url = text(repo?.url);
  const ours = isAdoRepoOf(
    {
      organizationUrl: url ? parseAdoRemote(url)?.organizationUrl : undefined,
      project: text(repo?.project?.name),
      repository: text(repo?.name),
    },
    remote,
  );
  return ours ? { provider: 'ado', number } : null;
}

/**
 * The PRs a shell call opened: only a command that runs `gh pr create` or
 * `az repos pr create` counts, and only its output is read, never the
 * command (a body naming another PR links nothing). gh prints the PR's URL
 * on a line of its own (also when the PR already exists), so only such a
 * line counts; one of origin's repository (`remote`) is its `pr`, another
 * repository's is left to the caller (see `CreatedPr`). az prints the PR as
 * a JSON object, whose own `pullRequestId` and `repository` count, never
 * the strings in it (its description can name other PRs); a PR of another
 * repository is none of the task's. Known limit: az's answer shaped by
 * `--query` or `-o table` names no repository and isn't read (a person or
 * agent links it with `dashctl tasks link --pr`).
 */
export function createdPrs(call: ToolCall, remote: string | null): CreatedPr[] {
  const tools = openers(call);
  if (!remote || tools.size === 0) return [];
  const found: CreatedPr[] = [];
  const note = (created: CreatedPr) => {
    const dup = found.some((f) =>
      created.pr ? f.pr && samePr(f.pr, created.pr) : f.url === created.url,
    );
    if (!dup) found.push(created);
  };
  for (const text of texts(call.response)) {
    if (tools.has('gh')) {
      for (const line of text.split('\n')) {
        const url = line.trim();
        if (!PR_URL_LINE.test(url)) continue;
        const pr = prOfRemote(url, remote);
        note(pr ? { pr, url } : { pr: null, url });
      }
    }
    if (tools.has('az')) {
      for (const answer of jsonObjects(text)) {
        const pr = azPrOf(answer, remote);
        if (pr) note({ pr, url: null });
      }
    }
  }
  return found;
}
