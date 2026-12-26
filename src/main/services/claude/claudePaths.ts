/**
 * Claude Code's user-config layout. Every user-config path is a `ClaudeHome`'s,
 * never `~/.claude` directly; a repo's own `.claude/` lives with its consumers.
 */

import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import { caught } from '@shared/caught';
import { pathIn } from '@shared/paths';
import { jobKey, type JobRef } from '@shared/supervisor';
import type { Task } from '@shared/types';
import { withinGitRepo } from '@main/services/git';
import { claudeVersionFor } from '@main/claudeContract/claudeVersions';
import { reportFindings } from '@main/claudeContract/driftReporter';
import { checkClaudeState } from '@main/claudeContract/internalSchemas';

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

// Names Windows reserves for devices: Claude Code won't use one as a directory.
const DEVICE_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/**
 * One Claude Code config folder with all that belongs to it: its sign-in,
 * settings, jobs and transcripts. `dir` is the folder's full path; null is the
 * one Dash's own environment gives: `CLAUDE_CONFIG_DIR` when set, else
 * `~/.claude`. That environment is read per call, so a change needs no restart.
 */
export class ClaudeHome {
  /** @internal Callers take theirs from `homeOf`, `homeOfProject` or `DEFAULT_HOME`. */
  constructor(readonly dir: string | null) {}

  /** The folder a session here finds in its `CLAUDE_CONFIG_DIR`; undefined when it has none. */
  private get named(): string | undefined {
    return this.dir ?? (process.env.CLAUDE_CONFIG_DIR || undefined);
  }

  configDir(): string {
    return this.named ?? path.join(os.homedir(), '.claude');
  }

  /** Claude Code's global state file (workspace trust among it): beside a named folder's own files, else in the home directory. */
  stateFile(): string {
    return path.join(this.named ?? os.homedir(), '.claude.json');
  }

  userSettingsFile(): string {
    return path.join(this.configDir(), 'settings.json');
  }

  /** Where every cwd's transcripts are, a folder each. */
  projectsDir(): string {
    return path.join(this.configDir(), 'projects');
  }

  /** Where Claude keeps a cwd's transcripts (and, for a repo root, its `memory/`). */
  projectDir(cwd: string): string {
    return path.join(this.projectsDir(), this.pinnedProjectDirName() ?? encodeProjectPath(cwd));
  }

  /** One folder per background session, by job id. */
  jobsDir(): string {
    return path.join(this.configDir(), 'jobs');
  }

  /**
   * What a `claude` started here needs in its environment. Nothing where Dash's
   * own names no folder: `~/.claude` written out would move `.claude.json` into it.
   */
  env(): { CLAUDE_CONFIG_DIR?: string } {
    return this.named === undefined ? {} : { CLAUDE_CONFIG_DIR: this.named };
  }

  /**
   * The project dir name `CLAUDE_CODE_PROJECT_DIR_NAME` pins for every cwd, or
   * null when Claude Code would ignore it: without `CLAUDE_CONFIG_DIR` (one name
   * under `~/.claude` would merge every project), or unless it is 1-64 letters,
   * digits, hyphens or underscores. Sessions Dash starts inherit its environment,
   * so its own is the one to read.
   */
  private pinnedProjectDirName(): string | null {
    const name = process.env.CLAUDE_CODE_PROJECT_DIR_NAME;
    if (!name || this.named === undefined) return null;
    return /^[A-Za-z0-9_-]{1,64}$/.test(name) && !DEVICE_NAME_RE.test(name) ? name : null;
  }
}

/** The home of Dash's own environment, for what belongs to no task and no project. */
export const DEFAULT_HOME = new ClaudeHome(null);

/** Every home Dash knows of. */
export function claudeHomes(): readonly ClaudeHome[] {
  return [DEFAULT_HOME];
}

/** The home the task's sessions are in. */
export function homeOf(_taskId: string): ClaudeHome {
  return DEFAULT_HOME;
}

/** The home a new session in the project starts in, whose memory and commands are the project's. */
export function homeOfProject(_projectId: string): ClaudeHome {
  return DEFAULT_HOME;
}

/** A background session. Its id is its home's own: another home can hold the same. */
export interface ClaudeJob {
  home: ClaudeHome;
  id: string;
}

/** The task's job; null when it has none. */
export function jobOf(task: Pick<Task, 'id' | 'jobId'> | undefined): ClaudeJob | null {
  return task?.jobId ? { home: homeOf(task.id), id: task.jobId } : null;
}

/** The job as the renderer and a listing name it. */
export const refOf = (job: ClaudeJob): JobRef => ({ home: job.home.dir, jobId: job.id });

/** The job as `sessionsByJob` keys it. */
export const keyOf = (job: ClaudeJob): string => jobKey(refOf(job));

/** The main checkout of the repo `dir` is in (a linked worktree's too) in the platform's own spelling, else null. */
export async function mainRepoRoot(dir: string): Promise<string | null> {
  if (!withinGitRepo(dir)) return null;
  try {
    const { stdout } = await execFileAsync(
      'git',
      ['rev-parse', '--path-format=absolute', '--git-common-dir'],
      { cwd: dir, timeout: 5000 },
    );
    // Git prints `C:/x` on Windows.
    const common = path.normalize(stdout.trim());
    return path.basename(common) === '.git' ? path.dirname(common) : null;
  } catch (err) {
    caught('claudePaths.mainRepoRoot', err);
    return null;
  }
}

/**
 * Whether the user accepted Claude Code's workspace trust prompt for `root`
 * in `home`. Read-only. For a linked worktree Claude Code records the acceptance
 * on the repo's main checkout, which then covers its worktrees; folders above
 * the repo don't count. Which separator it writes on Windows is unknown, so a
 * record counts in either. A field of another shape is reported as drift; only a
 * `true` flag trusts a folder.
 */
export async function isWorkspaceTrusted(home: ClaudeHome, root: string): Promise<boolean> {
  let state: unknown;
  try {
    state = JSON.parse(await fs.promises.readFile(home.stateFile(), 'utf8'));
  } catch {
    return false;
  }
  reportFindings('claude-state', checkClaudeState(state), claudeVersionFor());
  const projects = (state as { projects?: Record<string, { hasTrustDialogAccepted?: unknown }> })
    ?.projects;
  const accepted = Object.entries(projects ?? {}).flatMap(([dir, project]) =>
    project?.hasTrustDialogAccepted === true ? [dir] : [],
  );
  const trusted = (dir: string | null) => !!dir && accepted.some((a) => pathIn(a, dir) === '');
  return trusted(root) || trusted(await mainRepoRoot(root));
}
