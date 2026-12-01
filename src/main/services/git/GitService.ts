import { execFile, spawn } from 'child_process';
import { createParser } from './preCommitParser';
import { withExcludeEntry } from './gitExclude';
import { hasGit, NotAGitRepoError, readHeadBranch, withinGitRepo } from './gitPresence';
import { gitStderr } from './gitStderr';
import {
  GIT_LOCAL_TIMEOUT_MS,
  GIT_PUSH_TIMEOUT_MS,
  pushUrl,
  remoteUrl,
  runGit,
} from './localCommits';
import { RemoteError } from './remoteFailure';
import { unlinkSync, promises as fsPromises } from 'fs';
import { isAbsolute, join } from 'path';
import { promisify } from 'util';
import { IpcError } from '@main/utils/errors';
import { killTree } from '@main/utils/killTree';
import type { CommitClose, HookEvent } from '@shared/commitStream';
import { defaultBranch } from '@shared/newTaskBranch';
import type {
  FileChange,
  FileChangeStatus,
  GitStatus,
  GitUpstream,
  BranchInfo,
  CommitNode,
  CommitRef,
  GraphCommit,
  GraphConnection,
  CommitGraphData,
  CommitDetail,
  UpstreamCommits,
} from '@shared/types';

const execFileAsync = promisify(execFile);

export interface GitDetection {
  isGitRepo: boolean;
  remote: string | null;
  branch: string | null;
}

const MAX_DIFF_SIZE = 1024 * 1024; // 1MB max diff output
/** A commit as `parseCommit` reads it: hash, short hash, parents, author, time, subject, refs. */
const COMMIT_FORMAT = '%H%x00%h%x00%P%x00%an%x00%at%x00%s%x00%D';

/** Run git in `cwd`; a folder in no repository throws `NotAGitRepoError` with nothing spawned. */
async function git(cwd: string, args: string[], timeout = GIT_LOCAL_TIMEOUT_MS): Promise<string> {
  if (!withinGitRepo(cwd)) throw new NotAGitRepoError(cwd);
  const { stdout } = await execFileAsync('git', args, {
    cwd,
    maxBuffer: MAX_DIFF_SIZE * 2,
    timeout,
  });
  return stdout;
}

/**
 * `git` for a read of the working tree (status, diff) that leaves the index
 * alone. Plain, `git status` and `git diff` write the index's refreshed stats
 * back under index.lock, and a stage or unstage in that moment fails
 * ("index.lock exists"); `git diff` ignores --no-optional-locks (git 2.15+),
 * hence its own switch. A file whose stat alone changed then counts as
 * changed: `--numstat` reads its content and prints nothing for it, but
 * `--name-*` or `--raw` here would list it. Only for reads: git passes both settings on to
 * hooks (GIT_OPTIONAL_LOCKS, GIT_CONFIG_PARAMETERS), so a write's would run
 * under them.
 */
function gitRead(cwd: string, args: string[]): Promise<string> {
  return git(cwd, ['--no-optional-locks', '-c', 'diff.autoRefreshIndex=false', ...args]);
}

/** Wrap a translated message around the original error, preserving stderr/stack. */
function wrapGitError(message: string, cause: unknown): Error {
  const err = new Error(message);
  // ES2022 has Error.cause built-in, but we target ES2020 — assign manually.
  (err as Error & { cause?: unknown }).cause = cause;
  return err;
}

/**
 * Run a git write whose failure the person reads (a stage, a discard): it
 * throws with git's own reason ("Unable to create '…/index.lock': File
 * exists."), not the command line execFile leads with. Another git holding
 * the index is expected, not a fault: an `IpcError` (`BUSY`), which
 * `handle` answers without reporting it.
 */
async function gitWrite(cwd: string, args: string[]): Promise<void> {
  try {
    await git(cwd, args);
  } catch (error) {
    const reason = gitStderr(error)
      .split('\n')
      .map((line) => /^(?:fatal|error): (.+)/.exec(line)?.[1])
      .find(Boolean);
    if (reason && /index\.lock'?: File exists/.test(reason)) throw new IpcError(reason, 'BUSY');
    throw reason ? wrapGitError(reason, error) : error;
  }
}

function statusFromChar(c: string): FileChangeStatus {
  switch (c) {
    case 'M':
      return 'modified';
    case 'A':
      return 'added';
    case 'D':
      return 'deleted';
    case 'R':
      return 'renamed';
    case 'C':
      return 'added'; // copied → treat as added
    case 'U':
      return 'conflicted';
    default:
      return 'modified';
  }
}

// Split the first `n` space-delimited header fields off a porcelain v2 record;
// the rest is the path, which may hold spaces (and, under -z, any byte but NUL).
function splitV2Header(rec: string, n: number): { fields: string[]; path: string } {
  const fields: string[] = [];
  let idx = 0;
  for (let f = 0; f < n; f++) {
    const sp = rec.indexOf(' ', idx);
    if (sp === -1) {
      // Malformed record (fewer fields than expected) — bail with what we have.
      fields.push(rec.slice(idx));
      return { fields, path: '' };
    }
    fields.push(rec.slice(idx, sp));
    idx = sp + 1;
  }
  return { fields, path: rec.slice(idx) };
}

/**
 * Parse `git for-each-ref --format=%(upstream:remotename)%09%(upstream:remoteref)`
 * for one branch: `origin\trefs/heads/feat/x` → origin + feat/x. Null when it
 * tracks nothing, or another local branch (remote `.`).
 */
export function parseUpstream(out: string): GitUpstream | null {
  const [remote, ref] = out.trim().split('\t');
  if (!remote || remote === '.' || !ref?.startsWith('refs/heads/')) return null;
  return { remote, branch: ref.slice('refs/heads/'.length) };
}

/**
 * Parse `git worktree list --porcelain` into branch name → worktree path.
 * Prunable entries stay in: git refuses a second worktree on their branch
 * until `git worktree prune` runs.
 */
export function parseWorktreeList(out: string): Map<string, string> {
  const map = new Map<string, string>();
  let worktreePath: string | null = null;
  for (const line of out.split('\n')) {
    if (line.startsWith('worktree ')) {
      worktreePath = line.slice('worktree '.length);
      continue;
    }
    const match = line.match(/^branch refs\/heads\/(.+)$/);
    if (match && worktreePath) map.set(match[1]!, worktreePath);
  }
  return map;
}

/**
 * Parse `git status --porcelain=v2 -z` output into FileChange entries (counts
 * left at 0 for numstat). `-z` because without it git C-quotes unusual paths
 * and inlines a rename's origPath after a tab; with it paths are verbatim and
 * origPath is its own NUL field.
 */
export function parsePorcelainV2Z(raw: string): FileChange[] {
  const files: FileChange[] = [];
  const records = raw.split('\0');
  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    if (!rec) continue;
    const type = rec[0];

    if (type === '1' || type === '2') {
      const isRename = type === '2';
      // Ordinary: `1 XY sub mH mI mW hH hI <path>` → 8 header fields.
      // Rename:   `2 XY sub mH mI mW hH hI Xscore <path>` → 9, with origPath in
      //           the next NUL field.
      const { fields, path } = splitV2Header(rec, isRename ? 9 : 8);
      const xy = fields[1] ?? '..';
      let oldPath: string | undefined;
      if (isRename) {
        oldPath = records[i + 1];
        i++; // consume the trailing origPath field
      }
      const x = xy[0];
      const y = xy[1];
      // X is the staged (index) status, Y the worktree status. '.' = unchanged,
      // '?' never appears for changed entries — skip both.
      if (x && x !== '.' && x !== '?') {
        files.push({
          path,
          status: statusFromChar(x),
          staged: true,
          additions: 0,
          deletions: 0,
          oldPath: isRename ? oldPath : undefined,
        });
      }
      if (y && y !== '.' && y !== '?') {
        files.push({
          path,
          status: statusFromChar(y),
          staged: false,
          additions: 0,
          deletions: 0,
        });
      }
    } else if (type === '?') {
      files.push({
        path: rec.slice(2),
        status: 'untracked',
        staged: false,
        additions: 0,
        deletions: 0,
      });
    } else if (type === 'u') {
      // `u XY sub m1 m2 m3 mW h1 h2 h3 <path>` → 10 header fields.
      const { path } = splitV2Header(rec, 10);
      files.push({
        path,
        status: 'conflicted',
        staged: false,
        additions: 0,
        deletions: 0,
      });
    }
    // '#' header lines (with --branch; see parseBranchHeaders) and '!' ignored
    // lines (never requested here) are dropped.
  }
  return files;
}

/** What `git status --porcelain=v2 --branch` says about HEAD, from its `# branch.*` headers. */
export interface BranchHeaders {
  /** HEAD's commit, detached included; null before the first commit. */
  headSha: string | null;
  /** The checked-out branch (unborn included); null on a detached HEAD. */
  branch: string | null;
  /** The upstream's short name (`origin/feat/x`), when one is configured. */
  upstream: string | null;
  /** Ahead/behind the upstream; null when none is configured or its ref is
   *  gone (git prints no `branch.ab` then), which is when `@{upstream}` fails. */
  aheadBehind: { ahead: number; behind: number } | null;
}

/**
 * Parse the `# branch.*` headers of `git status --porcelain=v2 --branch -z`
 * (with `--ahead-behind`, so `branch.ab` holds counts, never `+? -?`). They
 * come first, so parsing stops at the first record that isn't a header.
 */
export function parseBranchHeaders(raw: string): BranchHeaders {
  const headers: BranchHeaders = { headSha: null, branch: null, upstream: null, aheadBehind: null };
  for (const rec of raw.split('\0')) {
    if (!rec.startsWith('# ')) {
      if (rec) break;
      continue;
    }
    const sp = rec.indexOf(' ', 2);
    const key = rec.slice(2, sp === -1 ? undefined : sp);
    const value = sp === -1 ? '' : rec.slice(sp + 1).trim();
    if (key === 'branch.oid') headers.headSha = value && value !== '(initial)' ? value : null;
    else if (key === 'branch.head') headers.branch = value && value !== '(detached)' ? value : null;
    else if (key === 'branch.upstream') headers.upstream = value || null;
    else if (key === 'branch.ab') {
      const m = /^\+(\d+) -(\d+)$/.exec(value);
      if (m) headers.aheadBehind = { ahead: Number(m[1]), behind: Number(m[2]) };
    }
  }
  return headers;
}

const UNTRACKED_ENRICHMENT_CAP = 500;
const UNTRACKED_FILE_SIZE_CAP = 1024 * 1024;

/** How many folders' status memos are kept (the polled task, and a few recent). */
const MEMO_CAP = 16;
/** Per folder: the last status's stat counts, and the key they were read under. */
const statusMemo = new Map<string, { key: string; files: FileChange[] }>();
/** Per folder: the branch's upstream, and the branch + upstream name it was read for. */
const upstreamMemo = new Map<string, { key: string; upstream: GitUpstream | null }>();

/** Set `key` as the newest entry, dropping the oldest past MEMO_CAP. */
function remember<V>(memo: Map<string, V>, key: string, value: V): void {
  memo.delete(key);
  memo.set(key, value);
  if (memo.size > MEMO_CAP) memo.delete(memo.keys().next().value!);
}

/**
 * What the stat counts read from the worktree, per changed file: size and
 * times of each file changed in the worktree (unstaged, conflicted, and
 * untracked while they are few enough to be counted). Staged counts read only
 * the index and HEAD, whose blobs the status records already name.
 */
async function worktreeStamps(cwd: string, files: FileChange[]): Promise<string[]> {
  const untracked = files.filter((f) => f.status === 'untracked').length;
  const read = files.filter(
    (f) => !f.staged && (f.status !== 'untracked' || untracked <= UNTRACKED_ENRICHMENT_CAP),
  );
  return Promise.all(
    read.map((f) =>
      fsPromises.stat(join(cwd, f.path)).then(
        (st) => `${st.size}:${st.mtimeMs}:${st.ctimeMs}`,
        () => '-',
      ),
    ),
  );
}

/** Whether the repo at `cwd` has a remote named origin; false when git can't say. */
async function hasOrigin(cwd: string): Promise<boolean> {
  try {
    const { stdout } = await execFileAsync('git', ['remote'], { cwd, timeout: 5000 });
    return stdout.split('\n').some((r) => r.trim() === 'origin');
  } catch {
    return false;
  }
}

export class GitService {
  /**
   * Branches checked out in the repo or any linked worktree → the worktree
   * holding each: git allows a branch in one worktree only.
   */
  static async getCheckedOutBranches(cwd: string): Promise<Map<string, string>> {
    try {
      return parseWorktreeList(await git(cwd, ['worktree', 'list', '--porcelain']));
    } catch {
      // Best effort — an unreadable worktree list just means nothing is flagged.
      return new Map();
    }
  }

  /**
   * The branches the repo already knows, most recent commit first: origin's
   * remote-tracking refs, or the local branches without an origin. Never
   * fetches or packs refs: every project switch lists through here, and New
   * task's own list does the fetch. Ahead/behind only for New task's default
   * (the project's `baseRef` when listed), so its notices are there before the
   * dialog's own fetch lands.
   */
  static async listKnownBranches(cwd: string, baseRef?: string): Promise<BranchInfo[]> {
    const branches = await this.listBranchRefs(cwd, await hasOrigin(cwd));
    const shown = defaultBranch(branches, baseRef);
    await this.enrichBranchesWithAheadBehind(cwd, shown ? [shown] : []);
    return branches;
  }

  /** Fetch from origin, then list as `listKnownBranches` does, with ahead/behind. */
  static async fetchAndListBranches(cwd: string): Promise<BranchInfo[]> {
    const origin = await hasOrigin(cwd);
    // A failed fetch still lists the local remote-tracking refs; its error
    // shows only when there is nothing to list.
    let fetchError: Error | null = null;
    if (origin) {
      // Pack loose refs first: a loose ref disagreeing with packed-refs (frequent
      // force-pushes) fails the fetch with "cannot lock ref". Best effort.
      try {
        await execFileAsync('git', ['pack-refs', '--all', '--prune'], {
          cwd,
          timeout: 10000,
        });
      } catch {
        // ignore — fetch will report its own error if there's a real problem
      }
      try {
        await execFileAsync('git', ['fetch', '--prune', 'origin'], {
          cwd,
          timeout: 30000,
        });
      } catch (err: unknown) {
        fetchError = RemoteError.of('Could not fetch from origin', err, {
          remote: await remoteUrl(cwd, runGit, 'origin'),
        });
        console.warn(`[GitService] fetch failed for ${cwd}: ${fetchError.message}`);
      }
    }

    const branches = await this.listBranchRefs(cwd, origin);
    if (fetchError && branches.length === 0) throw fetchError;
    await this.enrichBranchesWithAheadBehind(cwd, branches.slice(0, 20));
    return branches;
  }

  private static async listBranchRefs(cwd: string, origin: boolean): Promise<BranchInfo[]> {
    const checkedOut = await this.getCheckedOutBranches(cwd);
    const branches: BranchInfo[] = [];
    const add = (name: string, ref: string, shortHash = '', dateParts: string[] = []) =>
      branches.push({
        name,
        ref,
        shortHash,
        relativeDate: dateParts.join('\t'),
        checkedOut: checkedOut.has(name),
        checkedOutPath: checkedOut.get(name),
      });

    if (origin) {
      const { stdout } = await execFileAsync(
        'git',
        [
          'branch',
          '-r',
          // Full refnames: git shortens origin/HEAD to a bare `origin`.
          '--format=%(refname)\t%(objectname:short)\t%(committerdate:relative)',
          '--sort=-committerdate',
        ],
        { cwd, timeout: 15000 },
      );
      for (const line of stdout.split('\n').filter(Boolean)) {
        const [refname, shortHash, ...dateParts] = line.split('\t');
        const ref = refname?.replace(/^refs\/remotes\//, '');
        if (ref && !ref.endsWith('/HEAD')) {
          add(ref.replace(/^origin\//, ''), ref, shortHash, dateParts);
        }
      }
      return branches;
    }

    try {
      const { stdout } = await execFileAsync(
        'git',
        [
          'branch',
          '--format=%(refname:short)\t%(objectname:short)\t%(committerdate:relative)',
          '--sort=-committerdate',
        ],
        { cwd, timeout: 15000 },
      );
      for (const line of stdout.split('\n').filter(Boolean)) {
        const [name, shortHash, ...dateParts] = line.split('\t');
        if (name) add(name, name, shortHash, dateParts);
      }
      return branches;
    } catch {
      // No commits yet — no branches to list
      return [];
    }
  }

  /**
   * Git status from one `git status` (its headers give branch, HEAD and
   * ahead/behind). The stat counts are redone only when the status or a changed
   * file on disk moved since the last call.
   */
  static async getStatus(cwd: string): Promise<GitStatus> {
    let raw: string;
    try {
      raw = await gitRead(cwd, [
        'status',
        '--porcelain=v2',
        '--branch',
        '--ahead-behind',
        '-z',
        '--untracked-files=all',
      ]);
    } catch {
      // Not a git repo, or git failed: no changes, but the branch if it reads.
      return {
        branch: await this.getBranch(cwd),
        headSha: null,
        hasUpstream: false,
        upstream: null,
        ahead: 0,
        behind: 0,
        files: [],
      };
    }
    const { headSha, branch, upstream: upstreamName, aheadBehind } = parseBranchHeaders(raw);
    const upstream =
      aheadBehind && branch ? await this.getUpstreamMemo(cwd, branch, upstreamName) : null;
    const files = await this.getFileChanges(cwd, raw);
    return {
      branch,
      headSha,
      hasUpstream: aheadBehind !== null,
      upstream,
      ahead: aheadBehind?.ahead ?? 0,
      behind: aheadBehind?.behind ?? 0,
      files,
    };
  }

  /** `getUpstream`, read again only when the branch or its upstream's name changes. */
  private static async getUpstreamMemo(
    cwd: string,
    branch: string,
    upstreamName: string | null,
  ): Promise<GitUpstream | null> {
    const key = `${branch}\0${upstreamName ?? ''}`;
    const memo = upstreamMemo.get(cwd);
    if (memo?.key === key) return memo.upstream;
    const upstream = await this.getUpstream(cwd, branch);
    remember(upstreamMemo, cwd, { key, upstream });
    return upstream;
  }

  /**
   * The remote branch `branch` tracks (`origin` + `feat/x`), or null when it
   * tracks none, or a local branch (remote `.`).
   */
  static async getUpstream(cwd: string, branch: string): Promise<GitUpstream | null> {
    try {
      const out = await git(cwd, [
        'for-each-ref',
        '--format=%(upstream:remotename)%09%(upstream:remoteref)',
        `refs/heads/${branch}`,
      ]);
      return parseUpstream(out);
    } catch {
      return null;
    }
  }

  /**
   * A folder's git, as the New Project wizard and `dashctl projects add` see it:
   * a repository when it holds `.git`, with its `origin` URL and current branch.
   */
  static async detectRepo(folderPath: string): Promise<GitDetection> {
    if (!hasGit(folderPath)) {
      return { isGitRepo: false, remote: null, branch: null };
    }
    const remote = await git(folderPath, ['remote', 'get-url', 'origin']).then(
      (out) => out.trim() || null,
      () => null,
    );
    return { isGitRepo: true, remote, branch: await this.getBranch(folderPath) };
  }

  /** Make `folderPath` a git repository (`git init`); outside one, so not through `git()`. */
  static async init(folderPath: string): Promise<void> {
    await execFileAsync('git', ['init'], { cwd: folderPath, timeout: GIT_LOCAL_TIMEOUT_MS });
  }

  /** The `origin` remote's URL, or null without one. */
  static async getOriginUrl(cwd: string): Promise<string | null> {
    try {
      return (await git(cwd, ['remote', 'get-url', 'origin'])).trim() || null;
    } catch {
      return null;
    }
  }

  /** Whether a remote-tracking branch holds `sha` (it was pushed, as far as
   *  the last fetch knows). */
  static async isOnRemote(cwd: string, sha: string): Promise<boolean> {
    try {
      return (await git(cwd, ['branch', '-r', '--contains', sha])).trim() !== '';
    } catch {
      return false;
    }
  }

  /** The current branch name: read from HEAD's file, from git only where that can't tell. */
  static async getBranch(cwd: string): Promise<string | null> {
    const read = readHeadBranch(cwd);
    if (read !== undefined) return read;
    try {
      const out = await git(cwd, ['branch', '--show-current']);
      return out.trim() || null;
    } catch {
      return null;
    }
  }

  /**
   * Add `entry` to the repository's private `.git/info/exclude` (shared by all
   * of its worktrees). Idempotent; throws when `cwd` is not in a repository.
   */
  static async ensureExcluded(cwd: string, entry: string): Promise<void> {
    const common = (await git(cwd, ['rev-parse', '--git-common-dir'])).trim();
    const gitDir = isAbsolute(common) ? common : join(cwd, common);
    const infoDir = join(gitDir, 'info');
    await fsPromises.mkdir(infoDir, { recursive: true });
    const excludePath = join(infoDir, 'exclude');
    const existing = await fsPromises.readFile(excludePath, 'utf-8').catch(() => '');
    const next = withExcludeEntry(existing, entry);
    if (next !== null) await fsPromises.writeFile(excludePath, next, 'utf-8');
  }

  /**
   * Whether the checkout at `cwd` has commits on top of `sha` (a PR's last
   * commit): `sha` is a strict ancestor of HEAD. False when HEAD is `sha`,
   * behind it, elsewhere, or when `sha` isn't in the local repo.
   */
  static async hasMovedPast(cwd: string, sha: string): Promise<boolean> {
    try {
      const head = (await git(cwd, ['rev-parse', 'HEAD'])).trim();
      if (head === sha) return false;
      await git(cwd, ['merge-base', '--is-ancestor', sha, 'HEAD']);
      return true;
    } catch {
      return false;
    }
  }

  /** The commits behind `getStatus`'s ahead/behind: HEAD's unpushed ones and
   *  the upstream's tip. Empty / null without an upstream. */
  static async getUpstreamCommits(cwd: string): Promise<UpstreamCommits> {
    try {
      const [unpushed, head] = await Promise.all([
        git(cwd, ['rev-list', '@{upstream}..HEAD']),
        git(cwd, ['rev-parse', '@{upstream}']),
      ]);
      return { unpushed: unpushed.split('\n').filter(Boolean), upstreamHead: head.trim() };
    } catch {
      return { unpushed: [], upstreamHead: null };
    }
  }

  /**
   * The changed files in `git status` output `raw`, with stat counts, reused
   * while the status (it names each path's blobs) and the changed files stand still.
   */
  private static async getFileChanges(cwd: string, raw: string): Promise<FileChange[]> {
    // Hide only .claude/settings.local.json: Dash's per-task hooks, machine state.
    // The rest of .claude/ is the person's content.
    const files = parsePorcelainV2Z(raw).filter((f) => f.path !== '.claude/settings.local.json');

    // Stamped before counting: a file that changes meanwhile misses next time.
    const key = `${raw}\0${(await worktreeStamps(cwd, files)).join('\0')}`;
    const memo = statusMemo.get(cwd);
    if (memo?.key === key) return memo.files.map((f) => ({ ...f }));

    await this.enrichWithNumstat(cwd, files);
    // numstat doesn't cover untracked files.
    await this.enrichUntrackedLineCounts(cwd, files);

    remember(statusMemo, cwd, { key, files: files.map((f) => ({ ...f })) });
    return files;
  }

  /**
   * An untracked file's line count as its `additions`. Skips files over 1 MB and
   * caps the count of files, so a huge unignored vendor dump stays quick.
   */
  private static async enrichUntrackedLineCounts(cwd: string, files: FileChange[]): Promise<void> {
    const untracked = files.filter((f) => f.status === 'untracked');
    if (untracked.length === 0 || untracked.length > UNTRACKED_ENRICHMENT_CAP) return;
    await Promise.all(
      untracked.map(async (file) => {
        try {
          const abs = join(cwd, file.path);
          const stats = await fsPromises.stat(abs);
          if (!stats.isFile()) return;
          if (stats.size > UNTRACKED_FILE_SIZE_CAP) return;
          const buffer = await fsPromises.readFile(abs);
          let count = 0;
          for (let i = 0; i < buffer.length; i++) {
            if (buffer[i] === 0x0a) count++;
          }
          if (buffer.length > 0 && buffer[buffer.length - 1] !== 0x0a) count++;
          file.additions = count;
        } catch {
          // File vanished, unreadable, or permission denied — leave 0.
        }
      }),
    );
  }

  private static async enrichWithNumstat(cwd: string, files: FileChange[]): Promise<void> {
    // Staged and unstaged numstat; both only read, so they run side by side.
    const [stagedOut, unstagedOut] = await Promise.all([
      gitRead(cwd, ['diff', '--cached', '--numstat']).catch(() => ''),
      gitRead(cwd, ['diff', '--numstat']).catch(() => ''),
    ]);
    this.applyNumstat(stagedOut, files, true);
    this.applyNumstat(unstagedOut, files, false);
  }

  private static applyNumstat(output: string, files: FileChange[], staged: boolean): void {
    for (const line of output.split('\n').filter(Boolean)) {
      const parts = line.split('\t');
      if (parts.length < 3) continue;
      const additions = parts[0] === '-' ? 0 : parseInt(parts[0]!, 10) || 0;
      const deletions = parts[1] === '-' ? 0 : parseInt(parts[1]!, 10) || 0;
      const filePath = parts[2];
      const match = files.find((f) => f.path === filePath && f.staged === staged);
      if (match) {
        match.additions = additions;
        match.deletions = deletions;
      }
    }
  }

  /** Stage files in one git call: all or none, and no race on `.git/index.lock`. */
  static async stageFiles(cwd: string, filePaths: string[]): Promise<void> {
    if (filePaths.length === 0) return;
    await gitWrite(cwd, ['add', '--', ...filePaths]);
  }

  /** Stage every changed file. */
  static async stageAll(cwd: string): Promise<void> {
    await gitWrite(cwd, ['add', '-A']);
  }

  /** Unstage files in one git call. */
  static async unstageFiles(cwd: string, filePaths: string[]): Promise<void> {
    if (filePaths.length === 0) return;
    await gitWrite(cwd, ['reset', 'HEAD', '--', ...filePaths]);
  }

  /** Unstage everything. */
  static async unstageAll(cwd: string): Promise<void> {
    await gitWrite(cwd, ['reset', 'HEAD']);
  }

  /** Discard changes to files: one `git checkout` for the tracked, unlinks for the untracked. */
  static async discardFiles(cwd: string, filePaths: string[]): Promise<void> {
    if (filePaths.length === 0) return;
    // `-z`: verbatim paths (core.quotePath would quote unusual ones and break
    // the match against filePaths).
    const statusOut = await gitRead(cwd, ['status', '--porcelain', '-z', '--', ...filePaths]);
    const untracked = new Set<string>();
    for (const entry of statusOut.split('\0')) {
      if (entry.startsWith('?? ')) {
        untracked.add(entry.slice(3));
      }
    }
    const tracked = filePaths.filter((p) => !untracked.has(p));
    if (tracked.length > 0) {
      await gitWrite(cwd, ['checkout', 'HEAD', '--', ...tracked]);
    }
    for (const p of untracked) {
      try {
        unlinkSync(join(cwd, p));
      } catch {
        // Already gone or unwritable — keep going.
      }
    }
  }

  /** Append a path to the root `.gitignore` unless it is already listed. */
  static async addToGitignore(cwd: string, relPath: string): Promise<void> {
    const gitignorePath = join(cwd, '.gitignore');
    let existing = '';
    try {
      existing = await fsPromises.readFile(gitignorePath, 'utf8');
    } catch {
      // Doesn't exist yet — we'll create it.
    }
    const lines = existing.split('\n');
    const trimmed = lines.map((l) => l.trim());
    if (trimmed.includes(relPath)) return;
    const needsLeadingNewline = existing.length > 0 && !existing.endsWith('\n');
    const next = `${existing}${needsLeadingNewline ? '\n' : ''}${relPath}\n`;
    await fsPromises.writeFile(gitignorePath, next, 'utf8');
  }

  /**
   * Spawn `git commit` and stream parsed pre-commit/prek events. Returns a
   * cancel (the process tree); `onClose` runs once after the child exits.
   */
  static commitStreamed(
    cwd: string,
    message: string,
    options: { allowEmpty?: boolean },
    onEvent: (event: HookEvent) => void,
    onClose: (result: CommitClose) => void,
  ): { cancel: () => void } {
    const args = ['commit'];
    if (options.allowEmpty) args.push('--allow-empty');
    args.push('-m', message);

    const child = spawn('git', args, { cwd });
    const parser = createParser();
    let cancelled = false;

    let outBuf = '';
    let errBuf = '';
    function pumpLines(chunk: Buffer, kind: 'out' | 'err') {
      const ref = kind === 'out' ? outBuf : errBuf;
      const combined = ref + chunk.toString('utf8');
      const parts = combined.split('\n');
      const tail = parts.pop() ?? '';
      if (kind === 'out') outBuf = tail;
      else errBuf = tail;
      for (const line of parts) {
        for (const ev of parser.feed(line)) onEvent(ev);
      }
    }

    child.stdout.on('data', (c: Buffer) => pumpLines(c, 'out'));
    child.stderr.on('data', (c: Buffer) => pumpLines(c, 'err'));
    child.on('close', (exitCode, signal) => {
      for (const tail of [outBuf, errBuf]) {
        if (tail.length > 0) {
          for (const ev of parser.feed(tail)) onEvent(ev);
        }
      }
      for (const ev of parser.flush()) onEvent(ev);
      // A commit that landed just before the cancel reached it still landed.
      onClose({ exitCode, signal, cancelled: cancelled && exitCode !== 0 });
    });

    return {
      cancel: () => {
        cancelled = true;
        // The whole tree: on Windows a kill of git.exe leaves its hooks running.
        killTree(child);
      },
    };
  }

  /** Push to remote; a failure throws a `RemoteError`. Ten minutes, not git's
   *  usual 15 s: a pre-push hook may run a project's tests or build first. */
  static async push(cwd: string): Promise<void> {
    try {
      await git(cwd, ['push'], GIT_PUSH_TIMEOUT_MS);
    } catch (err) {
      const remote = await pushUrl(cwd, runGit);
      throw RemoteError.of('Could not push', err, { remote, op: 'push' });
    }
  }

  /** A branch's ahead/behind its configured upstream, else origin/<branch>. */
  static async getBranchAheadBehind(
    cwd: string,
    branch: string,
  ): Promise<{ hasUpstream: boolean; ahead: number; behind: number }> {
    for (const ref of [`${branch}@{upstream}`, `origin/${branch}`]) {
      try {
        const out = await git(cwd, ['rev-list', '--left-right', '--count', `${ref}...${branch}`]);
        const parts = out.trim().split(/\s+/);
        return {
          hasUpstream: true,
          behind: parseInt(parts[0] ?? '', 10) || 0,
          ahead: parseInt(parts[1] ?? '', 10) || 0,
        };
      } catch (error) {
        // Expected when this ref isn't a valid upstream (no tracking branch,
        // or origin/<branch> doesn't exist). Anything else is unexpected and
        // worth surfacing — timeouts, missing git binary, repo corruption.
        const stderr = gitStderr(error);
        const expected =
          /unknown revision/i.test(stderr) ||
          /bad revision/i.test(stderr) ||
          /ambiguous argument/i.test(stderr) ||
          /no such branch/i.test(stderr) ||
          /no upstream configured/i.test(stderr);
        if (!expected) {
          console.error('[GitService.getBranchAheadBehind] unexpected error', { branch, stderr });
        }
      }
    }
    return { hasUpstream: false, ahead: 0, behind: 0 };
  }

  /** Local branch names: a remote branch without one has no ahead/behind. */
  private static async getLocalBranchNames(cwd: string): Promise<Set<string>> {
    try {
      const out = await git(cwd, ['branch', '--format=%(refname:short)']);
      return new Set(
        out
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean),
      );
    } catch {
      return new Set();
    }
  }

  /** Ahead/behind counts for the branches that exist locally, in place, best effort. */
  private static async enrichBranchesWithAheadBehind(
    cwd: string,
    branches: BranchInfo[],
  ): Promise<void> {
    if (branches.length === 0) return;
    const localNames = await this.getLocalBranchNames(cwd);
    const slice = branches.filter((b) => localNames.has(b.name));
    const results = await Promise.allSettled(
      slice.map((b) => this.getBranchAheadBehind(cwd, b.name)),
    );
    for (let i = 0; i < results.length; i++) {
      const r = results[i]!;
      if (r.status === 'fulfilled' && r.value.hasUpstream) {
        slice[i]!.upstream = { ahead: r.value.ahead, behind: r.value.behind };
      } else if (r.status === 'rejected') {
        console.error('[GitService.enrichBranchesWithAheadBehind] rejected', {
          branch: slice[i]!.name,
          reason: r.reason,
        });
      }
    }
  }

  /** Check out a branch; common git errors become user-facing messages (the original as `cause`). */
  static async checkoutBranch(cwd: string, branch: string): Promise<void> {
    // `<branch> --` keeps git from reading the name as a pathspec (`.` would
    // discard unstaged changes); a leading '-' would still parse as an option.
    if (!branch || branch.startsWith('-')) {
      throw new Error(`Invalid branch name: '${branch}'`);
    }
    try {
      await git(cwd, ['checkout', branch, '--']);
    } catch (error: unknown) {
      const stderr = gitStderr(error);
      console.error('[GitService.checkoutBranch] failed', { branch, stderr });
      // The two "would be overwritten" cases need different advice — committed
      // changes can be stashed; untracked files cannot.
      if (/untracked working tree files would be overwritten/i.test(stderr)) {
        throw wrapGitError(
          `Cannot switch branches: untracked files in the working tree would be overwritten. Move or remove them first.`,
          error,
        );
      }
      if (/Your local changes to the following files would be overwritten/i.test(stderr)) {
        throw wrapGitError(
          'Cannot switch branches: you have uncommitted changes that would be overwritten. Commit or stash them first.',
          error,
        );
      }
      if (/pathspec .* did not match/i.test(stderr) || /invalid reference/i.test(stderr)) {
        throw wrapGitError(`Branch '${branch}' not found`, error);
      }
      throw error;
    }
  }

  /**
   * Fast-forward a local branch to origin's (New task's "Update from remote").
   * Not checked out: a self-fetch refspec advances the ref; checked out, git
   * refuses that, so a fast-forward-only merge in `cwd`. Diverged throws.
   */
  static async updateBranchToRemote(cwd: string, branch: string): Promise<void> {
    try {
      await git(cwd, ['fetch', 'origin', branch]);
    } catch (err) {
      const remote = await remoteUrl(cwd, runGit, 'origin');
      throw RemoteError.of(`Could not fetch ${branch} from origin`, err, { remote });
    }
    try {
      // Fetch refspecs only fast-forward: a non-ff update means diverged.
      await git(cwd, ['fetch', 'origin', `${branch}:${branch}`]);
    } catch (error: unknown) {
      const stderr = gitStderr(error);
      if (/refusing to fetch into branch|checked out/i.test(stderr)) {
        // Checked out somewhere: merge only if that is `cwd`; elsewhere it is
        // another task's branch, so refuse.
        const current = await GitService.getBranch(cwd);
        if (current !== branch) {
          throw wrapGitError(
            `Cannot update '${branch}' from remote — it's checked out in another worktree (in use by another task).`,
            error,
          );
        }
        try {
          await git(cwd, ['merge', '--ff-only', `origin/${branch}`]);
        } catch (mergeError: unknown) {
          throw wrapGitError(
            `Cannot update '${branch}' from remote — it has diverged from origin/${branch}.`,
            mergeError,
          );
        }
        return;
      }
      if (/non-fast-forward|not a fast-forward|\[rejected\]/i.test(stderr)) {
        throw wrapGitError(
          `Cannot update '${branch}' from remote — it has diverged from origin/${branch}.`,
          error,
        );
      }
      throw error;
    }
  }

  /**
   * Whether `branch` is a valid branch name that exists locally or on origin
   * (what checkoutBranch and an existing-branch worktree can use).
   */
  static async branchExists(cwd: string, branch: string): Promise<boolean> {
    return (await this.branchLocation(cwd, branch)) !== null;
  }

  /**
   * Where `branch` exists when it is a valid branch name: `local` first, else
   * `origin`; null when neither has it.
   */
  static async branchLocation(cwd: string, branch: string): Promise<'local' | 'origin' | null> {
    try {
      await git(cwd, ['check-ref-format', '--branch', branch]);
    } catch {
      return null;
    }
    const refs = [
      ['local', `refs/heads/${branch}`],
      ['origin', `refs/remotes/origin/${branch}`],
    ] as const;
    for (const [location, ref] of refs) {
      try {
        await git(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
        return location;
      } catch {
        // Not this one.
      }
    }
    return null;
  }

  static async remoteBranchExists(cwd: string, branch: string): Promise<boolean> {
    try {
      const output = await git(cwd, ['ls-remote', '--heads', 'origin', branch]);
      return output.trim().length > 0;
    } catch {
      return false;
    }
  }

  // ── Commit Graph ────────────────────────────────────────

  static async getCommitGraph(cwd: string, limit = 150, skip = 0): Promise<CommitGraphData> {
    const args = [
      'log',
      '--all',
      '--topo-order',
      `--max-count=${limit}`,
      `--skip=${skip}`,
      `--format=${COMMIT_FORMAT}`,
    ];

    let output: string;
    try {
      output = await git(cwd, args);
    } catch {
      return { commits: [], totalCount: 0, maxLanes: 0 };
    }

    const lines = output.split('\n').filter(Boolean);
    const commits = lines.map((line) => this.parseCommit(line));

    const graphCommits = this.assignLanes(commits);

    let totalCount = commits.length + skip;
    if (commits.length === limit) {
      try {
        const countOut = await git(cwd, ['rev-list', '--all', '--count']);
        totalCount = parseInt(countOut.trim(), 10) || totalCount;
      } catch {
        // keep estimate
      }
    }

    const maxLanes = graphCommits.reduce((max, gc) => Math.max(max, gc.lane + 1), 0);
    return { commits: graphCommits, totalCount, maxLanes };
  }

  /** One line of `COMMIT_FORMAT` output. */
  private static parseCommit(line: string): CommitNode {
    const parts = line.split('\0');
    return {
      hash: parts[0]!,
      shortHash: parts[1]!,
      parents: parts[2] ? parts[2].split(' ') : [],
      authorName: parts[3]!,
      authorDate: parseInt(parts[4]!, 10) || 0,
      subject: parts[5]!,
      refs: this.parseRefs(parts[6] || ''),
    };
  }

  static async getCommitDetail(cwd: string, hash: string): Promise<CommitDetail> {
    const out = await git(cwd, ['log', '-1', `--format=${COMMIT_FORMAT}`, hash]);
    const commit = this.parseCommit(out.trim());

    let body = '';
    try {
      body = (await git(cwd, ['log', '-1', '--format=%b', hash])).trim();
    } catch {
      // no body
    }

    let additions = 0;
    let deletions = 0;
    let filesChanged = 0;
    try {
      const statOut = await git(cwd, ['diff', '--shortstat', `${hash}~1`, hash]);
      const match = statOut.match(
        /(\d+) files? changed(?:, (\d+) insertions?\(\+\))?(?:, (\d+) deletions?\(-\))?/,
      );
      if (match) {
        filesChanged = parseInt(match[1]!, 10) || 0;
        additions = parseInt(match[2] ?? '', 10) || 0;
        deletions = parseInt(match[3] ?? '', 10) || 0;
      }
    } catch {
      // root commit or error
    }

    return { commit, body, stats: { additions, deletions, filesChanged } };
  }

  private static parseRefs(refStr: string): CommitRef[] {
    if (!refStr.trim()) return [];
    return refStr
      .split(',')
      .map((r) => {
        const trimmed = r.trim();
        if (trimmed.startsWith('HEAD -> ')) {
          return { name: trimmed.replace('HEAD -> ', ''), type: 'head' as const };
        }
        if (trimmed === 'HEAD') {
          return { name: 'HEAD', type: 'head' as const };
        }
        if (trimmed.startsWith('tag: ')) {
          return { name: trimmed.replace('tag: ', ''), type: 'tag' as const };
        }
        if (trimmed.includes('/')) {
          return { name: trimmed, type: 'remote' as const };
        }
        return { name: trimmed, type: 'local' as const };
      })
      .filter((r) => r.name !== 'origin/HEAD');
  }

  private static assignLanes(commits: CommitNode[]): GraphCommit[] {
    const result: GraphCommit[] = [];
    // Maps commit hash → { column, color }
    const activeLanes = new Map<string, { column: number; color: number }>();
    const freeColumns: number[] = [];
    let nextColumn = 0;
    let nextColor = 0;

    const rowIndex = new Map<string, number>();
    for (let i = 0; i < commits.length; i++) {
      rowIndex.set(commits[i]!.hash, i);
    }

    for (let row = 0; row < commits.length; row++) {
      const commit = commits[row]!;
      const connections: GraphConnection[] = [];

      let lane: { column: number; color: number };
      if (activeLanes.has(commit.hash)) {
        lane = activeLanes.get(commit.hash)!;
        activeLanes.delete(commit.hash);
      } else {
        const col = freeColumns.length > 0 ? freeColumns.shift()! : nextColumn++;
        lane = { column: col, color: nextColor++ % 8 };
      }

      for (let pi = 0; pi < commit.parents.length; pi++) {
        const parentHash = commit.parents[pi]!;
        const parentRow = rowIndex.get(parentHash);

        if (activeLanes.has(parentHash)) {
          // Parent already has a lane — draw merge line to it
          const parentLane = activeLanes.get(parentHash)!;
          connections.push({
            fromColumn: lane.column,
            toColumn: parentLane.column,
            fromRow: row,
            toRow: parentRow ?? row + 1,
            color: pi === 0 ? lane.color : parentLane.color,
            type: pi === 0 ? 'straight' : 'merge-in',
          });
        } else if (parentRow !== undefined) {
          // Parent is in our commit list — assign lane
          if (pi === 0) {
            // First parent inherits this commit's lane
            activeLanes.set(parentHash, { column: lane.column, color: lane.color });
            connections.push({
              fromColumn: lane.column,
              toColumn: lane.column,
              fromRow: row,
              toRow: parentRow,
              color: lane.color,
              type: 'straight',
            });
          } else {
            const col = freeColumns.length > 0 ? freeColumns.shift()! : nextColumn++;
            const color = nextColor++ % 8;
            activeLanes.set(parentHash, { column: col, color });
            connections.push({
              fromColumn: lane.column,
              toColumn: col,
              fromRow: row,
              toRow: parentRow,
              color,
              type: 'merge-out',
            });
          }
        }
      }

      // If this commit has no parents continuing, free the column
      if (commit.parents.length === 0 || !commit.parents.some((p) => rowIndex.has(p))) {
        // Only free if no parent will reuse it
        const columnStillActive = [...activeLanes.values()].some((l) => l.column === lane.column);
        if (!columnStillActive) {
          freeColumns.push(lane.column);
        }
      }

      result.push({
        commit,
        lane: lane.column,
        laneColor: lane.color,
        connections,
      });
    }

    return result;
  }
}
