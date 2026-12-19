import type { EditorCommitListItem } from '@shared/editor';
import {
  CHANGES_WINDOW,
  COMMIT_SEARCH_MAX,
  type CommitMatch,
  type CommitSearch,
  type CommitSearchHit,
} from '@shared/search';
import { gitHost, isGitHostLost } from './GitHost';
import { COMMIT_LOG_FORMAT, hasCommit, parseCommitLog } from './commitHistory';

const SEARCH_MAX_BUFFER = 5 * 1024 * 1024;
const SEARCH_TIMEOUT_MS = 10_000;
/** What a typed sha can be: an abbreviation git accepts, up to a full one. */
const SHA_PREFIX = /^[0-9a-f]{4,40}$/i;

/** One way a commit can match, and what git found for it. */
interface Found {
  matched: CommitMatch;
  commits: EditorCommitListItem[];
  truncated: boolean;
}

/**
 * The commits each way found, once each with every way it matched, newest
 * first; truncated if any way was.
 */
export function mergeCommitHits(found: readonly Found[]): CommitSearch {
  const byHash = new Map<string, CommitSearchHit>();
  for (const { matched, commits } of found) {
    for (const commit of commits) {
      const hit = byHash.get(commit.hash);
      if (hit) {
        if (!hit.matched.includes(matched)) hit.matched.push(matched);
      } else byHash.set(commit.hash, { ...commit, matched: [matched] });
    }
  }
  return {
    commits: [...byHash.values()].sort((a, b) => b.authorDate - a.authorDate),
    truncated: found.some((f) => f.truncated),
  };
}

/** `git log` over `rev` with `filter`, each commit with its line totals; none in a repository with no commits. */
async function logWith(
  cwd: string,
  rev: string,
  filter: string[],
  lane: string,
): Promise<{ commits: EditorCommitListItem[]; truncated: boolean }> {
  const args = [
    'log',
    ...filter,
    '--numstat',
    `--max-count=${COMMIT_SEARCH_MAX}`,
    `--format=${COMMIT_LOG_FORMAT}`,
    rev,
  ];
  try {
    const { stdout } = await gitHost.exec(args, {
      cwd,
      maxBuffer: SEARCH_MAX_BUFFER,
      timeout: SEARCH_TIMEOUT_MS,
      lane: `${lane}:${cwd}`,
    });
    const commits = parseCommitLog(stdout);
    return { commits, truncated: commits.length >= COMMIT_SEARCH_MAX };
  } catch (error) {
    if (isGitHostLost(error) || rev !== 'HEAD' || (await hasCommit(cwd, 'HEAD'))) throw error;
    return { commits: [], truncated: false };
  }
}

/** The commit a typed sha names, if it names one. */
async function commitBySha(cwd: string, query: string): Promise<EditorCommitListItem[]> {
  if (!SHA_PREFIX.test(query) || !(await hasCommit(cwd, query))) return [];
  const { stdout } = await gitHost.exec(
    ['log', '--numstat', '--max-count=1', `--format=${COMMIT_LOG_FORMAT}`, `${query}^{commit}`],
    { cwd, maxBuffer: SEARCH_MAX_BUFFER, timeout: SEARCH_TIMEOUT_MS },
  );
  return parseCommitLog(stdout);
}

/**
 * Where a search of changes stops: the commit just past the newest
 * `window`, excluded with its history; null for a history no longer.
 */
async function changesBoundary(cwd: string, window: number): Promise<string | null> {
  try {
    const { stdout } = await gitHost.exec(
      ['rev-list', '--max-count=1', `--skip=${window}`, 'HEAD'],
      { cwd, timeout: SEARCH_TIMEOUT_MS },
    );
    return stdout.trim() || null;
  } catch (error) {
    if (isGitHostLost(error) || (await hasCommit(cwd, 'HEAD'))) throw error;
    return null;
  }
}

/**
 * HEAD's commits (`range`'s, base..head, when given) whose message or author
 * holds `query` (a fixed string, case ignored), and the commit a typed sha
 * names, the three asked of git at once. With `changes`, instead the commits
 * whose diff adds or removes it (`-S`), through the newest `window` commits
 * of HEAD (all of a range): the slow search, asked apart so the rest shows
 * first. A newer search of the checkout replaces the one still running
 * (`SUPERSEDED`).
 */
export async function searchCommits(
  cwd: string,
  query: string,
  {
    range,
    changes = false,
    window = CHANGES_WINDOW,
  }: { range?: { base: string; head: string }; changes?: boolean; window?: number } = {},
): Promise<CommitSearch> {
  const rev = range ? `${range.base}..${range.head}` : 'HEAD';
  if (changes) {
    const boundary = range ? null : await changesBoundary(cwd, window);
    const found = await logWith(
      cwd,
      rev,
      ['-i', `-S${query}`, '--pickaxe-all', ...(boundary ? [`^${boundary}`] : [])],
      'search:changes',
    );
    return mergeCommitHits([{ matched: 'changes', ...found }]);
  }
  const [message, author, sha] = await Promise.all([
    logWith(cwd, rev, ['-i', '-F', `--grep=${query}`], 'search:message'),
    logWith(cwd, rev, ['-i', '-F', `--author=${query}`], 'search:author'),
    commitBySha(cwd, query),
  ]);
  return mergeCommitHits([
    { matched: 'message', ...message },
    { matched: 'author', ...author },
    { matched: 'sha', commits: sha, truncated: false },
  ]);
}
