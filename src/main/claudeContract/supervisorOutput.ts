import type { SupervisorState, SupervisorStatus } from '@shared/types';

/**
 * What `claude --bg` prints when it dispatches (the job id line and its
 * refusals) and the enums `claude agents --json` reports. Pure parsers of
 * Claude Code's output: the contract owns them, SupervisorService and
 * ptyManager call them.
 */

// ── Dispatch ────────────────────────────────────────────────

// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;

/** Short job id from the `backgrounded · <id> · <name>` line, or null. */
export function parseDispatchOutput(output: string): string | null {
  const m = output.replace(ANSI_RE, '').match(/^\s*backgrounded\s+·\s+([0-9a-f]{8})\b/m);
  return m ? m[1]! : null;
}

/**
 * The folder `claude --bg` refused because the user never accepted Claude
 * Code's workspace trust prompt for it ("Workspace not trusted. Run `claude`
 * in <root> once…"), or null. Claude keys trust on this root — the main
 * checkout, not a task's worktree.
 */
export function parseUntrustedRoot(output: string): string | null {
  const m = output
    .replace(ANSI_RE, '')
    .match(/Workspace not trusted\.\s+Run `claude` in (.+?) once\b/);
  return m ? m[1]!.trim() : null;
}

/**
 * The folder `claude --bg` refused because a `--add-dir` folder isn't
 * covered by workspace trust ("Added folder not trusted: <path>. Leave out
 * its --add-dir or, … start `claude` there once and accept the trust
 * prompt."; 2.1.332, live), or null. Accepting Claude Code's own trust
 * prompt in that folder is the supported fix.
 */
export function parseUntrustedAddDir(output: string): string | null {
  const m = output.replace(ANSI_RE, '').match(/Added folder not trusted: (.+?)\. Leave out\b/);
  return m ? m[1]!.trim() : null;
}

/** The CLI prints this when the job could not start; the prompt is then queued
 *  on the job, so the caller must not retry with the same prompt. */
export function isDispatchFailure(output: string): boolean {
  return /couldn't start a background session|could not start a background session/i.test(output);
}

// ── `claude agents --json` ──────────────────────────────────

export const SUPERVISOR_STATES = [
  'working',
  'blocked',
  'done',
  'failed',
  'stopped',
] as const satisfies readonly SupervisorState[];
export const SUPERVISOR_STATUSES = [
  'busy',
  'waiting',
  'idle',
] as const satisfies readonly SupervisorStatus[];
