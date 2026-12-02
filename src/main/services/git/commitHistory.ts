import { execFile } from 'child_process';
import { promisify } from 'util';
import type { EditorCommitListItem, FileChange, FileChangeStatus } from '@shared/types';

const execFileAsync = promisify(execFile);
const HISTORY_MAX_BUFFER = 5 * 1024 * 1024;
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

/** Asked once a read failed. `rev-parse --verify --quiet` exits 1, silently,
 *  only for a revision that names no commit (a gone sha, an unborn HEAD); 128
 *  is git failing (not a repository, a lock). */
export async function hasCommit(cwd: string, rev: string): Promise<boolean> {
  try {
    await execFileAsync('git', ['rev-parse', '--verify', '--quiet', `${rev}^{commit}`], {
      cwd,
      timeout: 5000,
    });
    return true;
  } catch (error) {
    if ((error as { code?: unknown }).code === 1) return false;
    throw error;
  }
}

/** One `--numstat` row: `<adds>\t<dels>\t<path>`, a binary file's '-' counting 0. */
export interface NumstatRow {
  path: string;
  additions: number;
  deletions: number;
}

/** Parse `--numstat` rows (not `-z`). Numbers only, so locale-independent. */
export function parseNumstat(out: string): NumstatRow[] {
  const rows: NumstatRow[] = [];
  for (const line of out.split('\n')) {
    const [adds, dels, ...pathParts] = line.split('\t');
    const path = pathParts.join('\t');
    if (!path) continue;
    rows.push({
      path,
      additions: parseInt(adds!, 10) || 0,
      deletions: parseInt(dels!, 10) || 0,
    });
  }
  return rows;
}

/** `git log --numstat`'s format for `parseCommitLog`: each commit opens with
 *  \x1e, its fields split by \x1f (the body, which can hold newlines, last),
 *  and \x1d closes them before its numstat rows. */
const COMMIT_LOG_FORMAT = '%x1e%H%x1f%h%x1f%an%x1f%at%x1f%s%x1f%b%x1d';

/** Parse `git log --numstat --format=COMMIT_LOG_FORMAT`: one git call for the
 *  commits and their line totals. A merge carries no numstat and stays 0/0. */
export function parseCommitLog(stdout: string): EditorCommitListItem[] {
  const commits: EditorCommitListItem[] = [];
  for (const record of stdout.split('\x1e')) {
    const end = record.indexOf('\x1d');
    if (end < 0) continue;
    const parts = record.slice(0, end).split('\x1f');
    if (parts.length < 6) continue;
    let additions = 0;
    let deletions = 0;
    for (const row of parseNumstat(record.slice(end + 1))) {
      additions += row.additions;
      deletions += row.deletions;
    }
    commits.push({
      hash: parts[0]!,
      shortHash: parts[1]!,
      authorName: parts[2] || '',
      authorDate: parseInt(parts[3]!, 10) || 0,
      subject: parts[4] || '',
      body: parts.slice(5).join('\x1f').trim(),
      additions,
      deletions,
    });
  }
  return commits;
}

/** HEAD's history, or `range`'s commits (base..head, both present locally),
 *  newest first, each with its line totals. A repository with no commits yet
 *  has none: an answer, not a failure. */
export async function listCommits(
  cwd: string,
  { limit = 50, range }: { limit?: number; range?: { base: string; head: string } } = {},
): Promise<EditorCommitListItem[]> {
  const rev = range ? `${range.base}..${range.head}` : 'HEAD';
  let stdout: string;
  try {
    ({ stdout } = await execFileAsync(
      'git',
      ['log', '--numstat', `--max-count=${limit}`, `--format=${COMMIT_LOG_FORMAT}`, rev],
      { cwd, maxBuffer: HISTORY_MAX_BUFFER, timeout: 15000 },
    ));
  } catch (error) {
    if (!range && !(await hasCommit(cwd, 'HEAD'))) return [];
    throw error;
  }
  return parseCommitLog(stdout);
}

function statusFromGitCode(code: string): FileChangeStatus {
  // git diff-tree --name-status emits A, M, D, R<score>, C<score>, T.
  if (code.startsWith('A')) return 'added';
  if (code.startsWith('D')) return 'deleted';
  if (code.startsWith('R')) return 'renamed';
  if (code.startsWith('C')) return 'renamed'; // treat copy like rename for UX
  return 'modified';
}

const diffTree = async (cwd: string, format: string, base: string, hash: string) =>
  (
    await execFileAsync('git', ['diff-tree', '--no-commit-id', '-r', format, base, hash], {
      cwd,
      maxBuffer: HISTORY_MAX_BUFFER,
      timeout: 15000,
    })
  ).stdout;

/** The files `hash` changed against `base` when given (a PR's merge-base),
 *  else against its parent (the empty tree for a root commit), with their
 *  line counts. A commit the checkout no longer has changed nothing: an
 *  answer, as its listing is, which the renderer drops a restored view on. */
export async function listCommitFiles(
  cwd: string,
  hash: string,
  base?: string,
): Promise<FileChange[]> {
  let against = base ?? `${hash}~1`;
  if (!base) {
    try {
      await execFileAsync('git', ['rev-parse', '--verify', against], { cwd, timeout: 5000 });
    } catch {
      against = EMPTY_TREE;
    }
  }

  let nameStatusOut: string;
  try {
    nameStatusOut = await diffTree(cwd, '--name-status', against, hash);
  } catch (error) {
    if (!(await hasCommit(cwd, hash))) return [];
    throw error;
  }
  const stats = new Map(
    parseNumstat(await diffTree(cwd, '--numstat', against, hash)).map((r) => [r.path, r]),
  );

  const files: FileChange[] = [];
  for (const line of nameStatusOut.split('\n')) {
    if (!line.trim()) continue;
    const parts = line.split('\t');
    const code = parts[0]!;
    const filePath = parts[parts.length - 1]!;
    const stat = stats.get(filePath);
    files.push({
      path: filePath,
      status: statusFromGitCode(code),
      staged: true,
      additions: stat?.additions ?? 0,
      deletions: stat?.deletions ?? 0,
      oldPath: code.startsWith('R') || code.startsWith('C') ? parts[1] : undefined,
    });
  }
  return files;
}
