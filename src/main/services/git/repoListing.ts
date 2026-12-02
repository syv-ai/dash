import { execFile } from 'child_process';
import path from 'path';
import { promisify } from 'util';
import type { RepoListing } from '@shared/editor';
import { hasCommit } from './commitHistory';
import { withinGitRepo } from './gitPresence';
import { isDirectory, listPlainFolder } from './plainFolder';

const execFileAsync = promisify(execFile);
const LISTING_MAX_BUFFER = 50 * 1024 * 1024;
const SYMLINK_MODE = '120000';

/** Split `paths` (relative to `cwd`) into files and directories, following
 *  symlinks: git lists a symlinked directory as one file-like entry. */
async function splitDirectories(cwd: string, paths: string[]): Promise<RepoListing> {
  const isDir = await Promise.all(paths.map((p) => isDirectory(path.join(cwd, p))));
  return {
    files: paths.filter((_, i) => !isDir[i]),
    dirs: paths.filter((_, i) => isDir[i]),
  };
}

/** Parse `git ls-files -s -z` (`<mode> <object> <stage>\t<path>\0`): each
 *  path once (a conflicted file has a line per stage), flagged when git
 *  stores it as a symlink. */
export function parseLsFilesStageZ(out: string): { path: string; symlink: boolean }[] {
  const seen = new Map<string, boolean>();
  for (const record of out.split('\0')) {
    const tab = record.indexOf('\t');
    if (tab < 0) continue;
    const p = record.slice(tab + 1);
    if (!seen.has(p)) seen.set(p, record.startsWith(SYMLINK_MODE));
  }
  return Array.from(seen, ([p, symlink]) => ({ path: p, symlink }));
}

/** The working tree's files: tracked + untracked, not ignored. A symlinked directory (git lists it as a
 *  file) comes back in `dirs`; tracked regular files aren't stat'ed. */
async function listWorkingRepoFiles(cwd: string): Promise<RepoListing> {
  // One git for both, not two: `-t` tags each record, `? ` an
  // untracked path, any other tag a staged entry.
  const { stdout } = await execFileAsync(
    'git',
    ['ls-files', '-t', '-s', '-z', '--others', '--exclude-standard'],
    { cwd, maxBuffer: LISTING_MAX_BUFFER, timeout: 15000 },
  );
  const records = stdout.split('\0').filter(Boolean);
  const untracked = records.filter((r) => r.startsWith('? ')).map((r) => r.slice(2));
  const tracked = parseLsFilesStageZ(
    records
      .filter((r) => !r.startsWith('? '))
      .map((r) => r.slice(2))
      .join('\0'),
  );
  const loose = await splitDirectories(cwd, [
    ...tracked.filter((t) => t.symlink).map((t) => t.path),
    ...untracked,
  ]);
  const files = new Set([...tracked.filter((t) => !t.symlink).map((t) => t.path), ...loose.files]);
  return { files: Array.from(files).sort(), dirs: loose.dirs.sort() };
}

/** Parse `git ls-files -z --others --ignored --exclude-standard --directory`.
 *  Git lists a collapsed directory *and* its children when it holds a nested
 *  repository (every Dash project: `.claude/worktrees/<task>/.git`); entries under
 *  an already-listed directory are dropped so each ignored subtree is one entry. */
export function parseIgnoredListingZ(out: string): { path: string; dir: boolean }[] {
  const entries = out
    .split('\0')
    .filter(Boolean)
    .map((p) => ({ path: p.replace(/\/$/, ''), dir: p.endsWith('/') }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  // Sorted, so a directory always precedes anything under it.
  const kept = new Set<string>();
  const result: { path: string; dir: boolean }[] = [];
  for (const e of entries) {
    let nested = false;
    for (let i = e.path.indexOf('/'); i !== -1; i = e.path.indexOf('/', i + 1)) {
      if (kept.has(e.path.slice(0, i))) {
        nested = true;
        break;
      }
    }
    if (nested || kept.has(e.path)) continue;
    kept.add(e.path);
    result.push(e);
  }
  return result;
}

/** Gitignored paths in the working tree.
 *  `--directory` collapses a fully-ignored directory (`node_modules/`) to one
 *  entry in `dirs`, for the tree to list lazily. Best-effort: empty on a git error. */
async function listIgnoredRepoFiles(cwd: string): Promise<RepoListing> {
  let out: string;
  try {
    out = (
      await execFileAsync(
        'git',
        ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory'],
        { cwd, maxBuffer: LISTING_MAX_BUFFER, timeout: 15000 },
      )
    ).stdout;
  } catch {
    return { files: [], dirs: [] };
  }
  const entries = parseIgnoredListingZ(out);
  // An ignored symlink to a directory has no trailing slash: stat those.
  const loose = await splitDirectories(
    cwd,
    entries.filter((e) => !e.dir).map((e) => e.path),
  );
  return {
    files: loose.files,
    dirs: [...entries.filter((e) => e.dir).map((e) => e.path), ...loose.dirs].sort(),
  };
}

/** The working tree's files and, beside them, its gitignored ones, read in
 *  parallel so the tree shows them at once; a plain folder (no repository)
 *  walked instead, with no git. */
export async function listWorkingTree(cwd: string): Promise<RepoListing> {
  if (!withinGitRepo(cwd)) return listPlainFolder(cwd);
  const [listing, ignored] = await Promise.all([
    listWorkingRepoFiles(cwd),
    listIgnoredRepoFiles(cwd),
  ]);
  return { ...listing, ignored };
}

/** Every file at `hash`. A commit the checkout no longer has lists no files:
 *  an answer, which the renderer drops a restored view on. Any other failure
 *  stays a failure. */
export async function listCommitTree(cwd: string, hash: string): Promise<RepoListing> {
  let out: string;
  try {
    ({ stdout: out } = await execFileAsync('git', ['ls-tree', '-r', '-z', '--name-only', hash], {
      cwd,
      maxBuffer: LISTING_MAX_BUFFER,
      timeout: 15000,
    }));
  } catch (error) {
    if (!(await hasCommit(cwd, hash))) return { files: [], dirs: [] };
    throw error;
  }
  // A commit's symlinks are blobs (their target path): files here.
  return { files: out.split('\0').filter(Boolean).sort(), dirs: [] };
}
