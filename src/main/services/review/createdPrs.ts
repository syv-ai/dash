import { samePr, type PrRef } from '@shared/pr';
import { parseAdoRemote, prOfRemote } from '@shared/urls';

/** A finished tool call, as a PostToolUse hook tells it. */
export interface ToolCall {
  name: string;
  input: unknown;
  response: unknown;
}

/** The tools that run a shell command, each with it in `command`. */
const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);

/** A command that opens a PR, anywhere in a chain (`cd x && gh pr create …`). */
const OPENS_PR = /\b(?:gh\s+pr\s+create|az\s+repos\s+pr\s+create)\b/;

/** A web URL in free text, up to whitespace, a quote or a closing bracket. */
const URL_IN_TEXT = /https?:\/\/[^\s"'<>()[\]{}]+/g;

/** `az repos pr create`'s answer, as far as it places the PR. */
interface AzPr {
  pullRequestId?: unknown;
  repository?: { name?: unknown; url?: unknown; project?: { name?: unknown } };
}

/** Every string and object in `value`, a string holding JSON (az's output)
 *  read into its own. */
function* leaves(value: unknown, depth = 0): Generator<string | object> {
  if (depth > 32) return;
  if (typeof value === 'string') {
    yield value;
    const text = value.trim();
    if (!/^[[{]/.test(text)) return;
    try {
      yield* leaves(JSON.parse(text) as unknown, depth + 1);
    } catch {
      // Output that only starts like JSON: its URLs are still read as text.
    }
  } else if (value && typeof value === 'object') {
    yield value;
    for (const v of Object.values(value)) yield* leaves(v, depth + 1);
  }
}

/** `az repos pr create`'s PR, when it is of the repository `remote` points at. */
function azPrOf(o: AzPr, remote: string): PrRef | null {
  const own = parseAdoRemote(remote);
  const repo = o.repository;
  const number = o.pullRequestId;
  if (!own?.repository || typeof number !== 'number' || !Number.isInteger(number)) return null;
  const same = (a: unknown, b: string) =>
    typeof a === 'string' && a.toLowerCase() === b.toLowerCase();
  // Its API url names the project by id, so only the organization is read off it.
  const org = typeof repo?.url === 'string' ? parseAdoRemote(repo.url)?.organizationUrl : undefined;
  const ours =
    same(repo?.name, own.repository) &&
    same(repo?.project?.name, own.project) &&
    (org === undefined || same(org, own.organizationUrl));
  return ours && number > 0 ? { provider: 'ado', number } : null;
}

/** Whether the call ran a shell command that opens a PR (`gh pr create`,
 *  `az repos pr create`), anywhere in a chain. */
export function opensPr(call: ToolCall): boolean {
  const command = (call.input as { command?: unknown } | null)?.command;
  return SHELL_TOOLS.has(call.name) && typeof command === 'string' && OPENS_PR.test(command);
}

/**
 * The PRs of the repository `remote` points at that a shell call opened:
 * only a command that runs `gh pr create` or `az repos pr create` counts,
 * and only its output is read, never the command (a body naming another PR
 * links nothing). Every string in the response is read whatever its shape:
 * a PR's web URL in it (`prOfRemote`), and az's JSON answer (`pullRequestId`
 * with its repository). A PR of another repository is none of the task's.
 */
export function createdPrs(call: ToolCall, remote: string | null): PrRef[] {
  if (!remote || !opensPr(call)) return [];
  const found: PrRef[] = [];
  const note = (pr: PrRef | null) => {
    if (pr && !found.some((f) => samePr(f, pr))) found.push(pr);
  };
  for (const leaf of leaves(call.response)) {
    if (typeof leaf === 'object') {
      if ('pullRequestId' in leaf) note(azPrOf(leaf as AzPr, remote));
      continue;
    }
    for (const [url] of leaf.matchAll(URL_IN_TEXT)) {
      note(prOfRemote(url.replace(/[.,;:!?]+$/, ''), remote));
    }
  }
  return found;
}
