import { promises as fsPromises } from 'fs';
import { join } from 'path';
import { parseNumstat } from './commitHistory';
import { getCurrentBranch } from './gitBranches';
import { git, gitRead } from './gitCommand';
import { caught, caughtAs } from '@shared/caught';
import type {
  FileChange,
  FileChangeStatus,
  GitStatus,
  GitUpstream,
  UpstreamCommits,
} from '@shared/git';
import { readRefusal } from './personsFile';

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
        (err: unknown) => {
          caught('gitStatus.stamp', readRefusal(err));
          return '-';
        },
      ),
    ),
  );
}

/**
 * Git status from one `git status` (its headers give branch, HEAD and
 * ahead/behind). The stat counts are redone only when the status or a changed
 * file on disk moved since the last call.
 */
export async function getGitStatus(cwd: string): Promise<GitStatus> {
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
      branch: await getCurrentBranch(cwd),
      headSha: null,
      hasUpstream: false,
      upstream: null,
      ahead: 0,
      behind: 0,
      files: [],
    };
  }
  const { headSha, branch, upstream: upstreamName, aheadBehind } = parseBranchHeaders(raw);
  const upstream = aheadBehind && branch ? await getUpstreamMemo(cwd, branch, upstreamName) : null;
  const files = await getFileChanges(cwd, raw);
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

/** `getGitUpstream`, read again only when the branch or its upstream's name changes. */
async function getUpstreamMemo(
  cwd: string,
  branch: string,
  upstreamName: string | null,
): Promise<GitUpstream | null> {
  const key = `${branch}\0${upstreamName ?? ''}`;
  const memo = upstreamMemo.get(cwd);
  if (memo?.key === key) return memo.upstream;
  const upstream = await getGitUpstream(cwd, branch);
  remember(upstreamMemo, cwd, { key, upstream });
  return upstream;
}

/**
 * The remote branch `branch` tracks (`origin` + `feat/x`), or null when it
 * tracks none, or a local branch (remote `.`).
 */
export async function getGitUpstream(cwd: string, branch: string): Promise<GitUpstream | null> {
  try {
    const out = await git(cwd, [
      'for-each-ref',
      '--format=%(upstream:remotename)%09%(upstream:remoteref)',
      `refs/heads/${branch}`,
    ]);
    return parseUpstream(out);
  } catch (err) {
    caught('gitStatus.upstream', err);
    return null;
  }
}

/** The commits behind `getGitStatus`'s ahead/behind: HEAD's unpushed ones and
 *  the upstream's tip. Empty / null without an upstream. */
export async function getUpstreamCommits(cwd: string): Promise<UpstreamCommits> {
  try {
    const [unpushed, head] = await Promise.all([
      git(cwd, ['rev-list', '@{upstream}..HEAD']),
      git(cwd, ['rev-parse', '@{upstream}']),
    ]);
    return { unpushed: unpushed.split('\n').filter(Boolean), upstreamHead: head.trim() };
  } catch (err) {
    caught('gitStatus.upstreamCommits', err);
    return { unpushed: [], upstreamHead: null };
  }
}

/**
 * The changed files in `git status` output `raw`, with stat counts, reused
 * while the status (it names each path's blobs) and the changed files stand still.
 */
async function getFileChanges(cwd: string, raw: string): Promise<FileChange[]> {
  // Hide only .claude/settings.local.json: machine state, by its name.
  // The rest of .claude/ is the person's content.
  const files = parsePorcelainV2Z(raw).filter((f) => f.path !== '.claude/settings.local.json');

  // Stamped before counting: a file that changes meanwhile misses next time.
  const key = `${raw}\0${(await worktreeStamps(cwd, files)).join('\0')}`;
  const memo = statusMemo.get(cwd);
  if (memo?.key === key) return memo.files.map((f) => ({ ...f }));

  await enrichWithNumstat(cwd, files);
  // numstat doesn't cover untracked files.
  await enrichUntrackedLineCounts(cwd, files);

  remember(statusMemo, cwd, { key, files: files.map((f) => ({ ...f })) });
  return files;
}

/**
 * An untracked file's line count as its `additions`. Skips files over 1 MB and
 * caps the count of files, so a huge unignored vendor dump stays quick.
 */
async function enrichUntrackedLineCounts(cwd: string, files: FileChange[]): Promise<void> {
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
      } catch (err) {
        // File vanished, unreadable, or permission denied — leave 0.
        caught('gitStatus.untrackedLines', readRefusal(err));
      }
    }),
  );
}

async function enrichWithNumstat(cwd: string, files: FileChange[]): Promise<void> {
  // Staged and unstaged numstat; both only read, so they run side by side.
  const [stagedOut, unstagedOut] = await Promise.all([
    gitRead(cwd, ['diff', '--cached', '--numstat']).catch(caughtAs('gitStatus.stagedNumstat', '')),
    gitRead(cwd, ['diff', '--numstat']).catch(caughtAs('gitStatus.numstat', '')),
  ]);
  applyNumstat(stagedOut, files, true);
  applyNumstat(unstagedOut, files, false);
}

function applyNumstat(output: string, files: FileChange[], staged: boolean): void {
  for (const row of parseNumstat(output)) {
    const match = files.find((f) => f.path === row.path && f.staged === staged);
    if (match) {
      match.additions = row.additions;
      match.deletions = row.deletions;
    }
  }
}
