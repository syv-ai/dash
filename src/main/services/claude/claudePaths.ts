/**
 * Claude Code's user-config layout (`CLAUDE_CONFIG_DIR`, else `~/.claude`).
 * Every user-config path resolves through `claudeConfigDir()`, never
 * `~/.claude` directly; a repo's own `.claude/` lives with its consumers.
 */

import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import { writeFileAtomic } from '@main/utils/atomicWrite';
import { withinGitRepo } from '@main/services/git';

const execFileAsync = promisify(execFile);

/** Claude Code caps encoded dir names at this length and appends a hash. */
const MAX_ENCODED_LENGTH = 200;

/** Java's `String.hashCode` — the hash Claude Code uses for the overflow suffix. */
function javaStringHash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  return h;
}

/**
 * Encode a cwd to the directory name Claude Code uses under `projects/`:
 * every non-alphanumeric character becomes `-` (so `/`, `\`, `:` and the `.`
 * of `.claude/worktrees` alike), and names past 200 characters are cut and
 * suffixed with a base36 hash of the raw path. Mirrors Claude Code 2.1.x
 * exactly; a mismatch makes transcript and memory lookups silently miss.
 */
export function encodeProjectPath(absolutePath: string): string {
  const encoded = absolutePath.replace(/[^a-zA-Z0-9]/g, '-');
  if (encoded.length <= MAX_ENCODED_LENGTH) return encoded;
  const hash = Math.abs(javaStringHash(absolutePath)).toString(36);
  return `${encoded.slice(0, MAX_ENCODED_LENGTH)}-${hash}`;
}

/** Claude Code's config root: `CLAUDE_CONFIG_DIR` when set, else `~/.claude`.
 *  Read per call so a changed env is picked up without a restart. */
export function claudeConfigDir(): string {
  return process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
}

/** User settings: `<config dir>/settings.json`. */
export function claudeUserSettingsFile(): string {
  return path.join(claudeConfigDir(), 'settings.json');
}

// Names Windows reserves for devices: Claude Code won't use one as a directory.
const DEVICE_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/**
 * The project dir name `CLAUDE_CODE_PROJECT_DIR_NAME` pins for every cwd, or
 * null when Claude Code would ignore it: without `CLAUDE_CONFIG_DIR` (one name
 * under `~/.claude` would merge every project), or unless it is 1-64 letters,
 * digits, hyphens or underscores. Sessions Dash starts inherit its environment,
 * so its own is the one to read.
 */
function pinnedProjectDirName(): string | null {
  const name = process.env.CLAUDE_CODE_PROJECT_DIR_NAME;
  if (!name || !process.env.CLAUDE_CONFIG_DIR) return null;
  return /^[A-Za-z0-9_-]{1,64}$/.test(name) && !DEVICE_NAME_RE.test(name) ? name : null;
}

/** Where Claude keeps a cwd's transcripts (and, for a repo root, its `memory/`). */
export function claudeProjectDir(cwd: string): string {
  return path.join(claudeConfigDir(), 'projects', pinnedProjectDirName() ?? encodeProjectPath(cwd));
}

/** Claude Code's global state file (workspace trust among it): beside a custom config dir, else in the home directory. */
export function claudeStateFile(): string {
  return path.join(process.env.CLAUDE_CONFIG_DIR || os.homedir(), '.claude.json');
}

/** The main checkout of the repo `dir` is in (a linked worktree's too), else null. */
export async function mainRepoRoot(dir: string): Promise<string | null> {
  if (!withinGitRepo(dir)) return null;
  try {
    const { stdout } = await execFileAsync(
      'git',
      ['rev-parse', '--path-format=absolute', '--git-common-dir'],
      { cwd: dir, timeout: 5000 },
    );
    const common = stdout.trim();
    return path.basename(common) === '.git' ? path.dirname(common) : null;
  } catch {
    return null;
  }
}

/**
 * Whether the user accepted Claude Code's workspace trust prompt for `root`.
 * Read-only. For a linked worktree Claude Code records the acceptance on the
 * repo's main checkout, which then covers its worktrees; folders above the
 * repo don't count.
 */
export async function isWorkspaceTrusted(root: string): Promise<boolean> {
  let projects: Record<string, { hasTrustDialogAccepted?: unknown }> | undefined;
  try {
    const state: unknown = JSON.parse(await fs.promises.readFile(claudeStateFile(), 'utf8'));
    projects = (state as { projects?: typeof projects })?.projects;
  } catch {
    return false;
  }
  const trusted = (dir: string | null) => !!dir && projects?.[dir]?.hasTrustDialogAccepted === true;
  return trusted(root) || trusted(await mainRepoRoot(root));
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Record `dir` as trusted, as accepting Claude Code's trust prompt there would
 * (`projects[dir].hasTrustDialogAccepted`, the alternative Claude Code's own
 * refusal names). Only for a folder Dash made for itself, never one the person
 * chose. Read and written in one synchronous step, so a Claude Code process
 * writing the file meanwhile has the least room to cross it. A missing or
 * unreadable state file is left alone: the trust prompt still covers the folder.
 */
export async function recordWorkspaceTrust(dir: string): Promise<void> {
  if (await isWorkspaceTrusted(dir)) return;
  const file = claudeStateFile();
  let state: unknown;
  let mode: number;
  try {
    mode = fs.statSync(file).mode & 0o777;
    state = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return;
  }
  if (!isRecord(state)) return;
  const projects = isRecord(state.projects) ? state.projects : {};
  const entry = isRecord(projects[dir]) ? projects[dir] : {};
  projects[dir] = { ...entry, hasTrustDialogAccepted: true };
  writeFileAtomic(file, JSON.stringify({ ...state, projects }, null, 2), { mode });
}
