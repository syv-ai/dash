import { promises as fsPromises } from 'fs';
import { isAbsolute, join } from 'path';
import { caught } from '@shared/caught';
import { gitHost } from './GitHost';
import { getCurrentBranch } from './gitBranches';
import { git, GIT_LOCAL_TIMEOUT_MS } from './gitCommand';
import { withExcludeEntry } from './gitExclude';
import { hasGit } from './gitPresence';

export interface GitDetection {
  isGitRepo: boolean;
  remote: string | null;
  branch: string | null;
}

/**
 * A folder's git, as the New Project wizard and `dashctl projects add` see it:
 * a repository when it holds `.git`, with its `origin` URL and current branch.
 */
export async function detectRepo(folderPath: string): Promise<GitDetection> {
  if (!hasGit(folderPath)) {
    return { isGitRepo: false, remote: null, branch: null };
  }
  const remote = await git(folderPath, ['remote', 'get-url', 'origin']).then(
    (out) => out.trim() || null,
    (err: unknown) => {
      caught('gitRepo.detect', err);
      return null;
    },
  );
  return { isGitRepo: true, remote, branch: await getCurrentBranch(folderPath) };
}

/** Make `folderPath` a git repository (`git init`); outside one, so not through `git()`. */
export async function initGitRepo(folderPath: string): Promise<void> {
  await gitHost.exec(['init'], { cwd: folderPath, timeout: GIT_LOCAL_TIMEOUT_MS });
}

/** The `origin` remote's URL, or null without one. */
export async function getOriginUrl(cwd: string): Promise<string | null> {
  try {
    return (await git(cwd, ['remote', 'get-url', 'origin'])).trim() || null;
  } catch (err) {
    caught('gitRepo.origin', err);
    return null;
  }
}

/**
 * Add `entry` to the repository's private `.git/info/exclude` (shared by all
 * of its worktrees). Idempotent; throws when `cwd` is not in a repository.
 */
export async function ensureGitExcluded(cwd: string, entry: string): Promise<void> {
  const common = (await git(cwd, ['rev-parse', '--git-common-dir'])).trim();
  const gitDir = isAbsolute(common) ? common : join(cwd, common);
  const infoDir = join(gitDir, 'info');
  await fsPromises.mkdir(infoDir, { recursive: true });
  const excludePath = join(infoDir, 'exclude');
  const existing = await fsPromises.readFile(excludePath, 'utf-8').catch((err: unknown) => {
    caught('gitRepo.readExclude', err);
    return '';
  });
  const next = withExcludeEntry(existing, entry);
  if (next !== null) await fsPromises.writeFile(excludePath, next, 'utf-8');
}
