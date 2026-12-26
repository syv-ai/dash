import * as path from 'path';
import { encodeProjectPath, type ClaudeHome } from './claudePaths';

/**
 * Where a Claude Code session keeps its working files (pure):
 * - a background session's (every task's) `<config dir>/jobs/<id>/tmp/`
 *   (docs/en/agent-view), where a 2.1.332 task session wrote its scratch files
 *   (live, 2026-11-26);
 * - the session scratchpad (docs/en/claude-directory), named by payloads as
 *   `scratchpad_dir` (2.1.257+), empty for a background session; before any
 *   payload it is derived from `<temp>/claude-<uid>/<project>/<session-id>/scratchpad`.
 */

/** A background session's scratch folder; null for an id that isn't one. */
export function jobScratchDir(home: ClaudeHome, jobId: string): string | null {
  return /^[\w-]+$/.test(jobId) ? path.join(home.jobsDir(), jobId, 'tmp') : null;
}

/** The payload's `scratchpad_dir`, when it is an absolute path. */
export function scratchpadFromPayload(payload: Record<string, unknown>): string | null {
  const dir = payload.scratchpad_dir;
  return typeof dir === 'string' && path.isAbsolute(dir) ? path.resolve(dir) : null;
}

export interface ScratchpadEnv {
  platform: NodeJS.Platform;
  /** `process.getuid()`; undefined on Windows. */
  uid: number | undefined;
  /** `CLAUDE_CODE_TMPDIR`, when set in Dash's environment. */
  tmpOverride: string | undefined;
  osTmp: string;
}

/**
 * Where a session started in `cwd` keeps its scratchpad, by the documented
 * layout; null where Dash can't tell (Windows hashes `<project>`, no uid).
 * A user's `CLAUDE_CODE_TMPDIR` set only in Claude Code's settings is not in
 * Dash's environment: the payload's own dir corrects it once one arrives.
 */
export function deriveScratchpadDir(
  cwd: string,
  sessionId: string,
  env: ScratchpadEnv,
): string | null {
  if (env.platform === 'win32' || env.uid === undefined) return null;
  if (!/^[\w-]+$/.test(sessionId)) return null;
  const temp = env.tmpOverride || (env.platform === 'darwin' ? '/private/tmp' : env.osTmp);
  return path.join(temp, `claude-${env.uid}`, encodeProjectPath(cwd), sessionId, 'scratchpad');
}
