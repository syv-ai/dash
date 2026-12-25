import * as path from 'path';
import { gitHost } from './GitHost';
import { git, runGit, wrapGitError } from './gitCommand';
import { readHeadBranch } from './gitPresence';
import { gitStderr } from './gitStderr';
import { remoteUrl } from './localCommits';
import { RemoteError } from './remoteFailure';
import { caught } from '@shared/caught';
import { defaultBranch } from '@shared/newTaskBranch';
import type { BranchInfo } from '@shared/git';

/** A checkout git has registered for a repo: the main one or a linked worktree. */
interface RegisteredWorktree {
  /** In the platform's own spelling (git prints `C:/x` on Windows). */
  path: string;
  /** Null when HEAD is detached. */
  branch: string | null;
}

/**
 * Parse `git worktree list --porcelain`. Prunable entries stay in: git refuses
 * a second worktree on their branch until `git worktree prune` runs.
 */
export function parseWorktreeList(out: string): RegisteredWorktree[] {
  const worktrees: RegisteredWorktree[] = [];
  for (const line of out.split('\n')) {
    if (line.startsWith('worktree ')) {
      worktrees.push({ path: path.normalize(line.slice('worktree '.length)), branch: null });
      continue;
    }
    const branch = /^branch refs\/heads\/(.+)$/.exec(line)?.[1];
    const current = worktrees.at(-1);
    if (branch && current) current.branch = branch;
  }
  return worktrees;
}

/** Every worktree git has registered for the repo at `cwd`; rejects when git can't say. */
export async function listWorktrees(cwd: string): Promise<RegisteredWorktree[]> {
  return parseWorktreeList(await git(cwd, ['worktree', 'list', '--porcelain']));
}

/** Whether the repo at `cwd` has a remote named origin; false when git can't say. */
async function hasOrigin(cwd: string): Promise<boolean> {
  try {
    const { stdout } = await gitHost.exec(['remote'], { cwd, timeout: 5000 });
    return stdout.split('\n').some((r) => r.trim() === 'origin');
  } catch (err) {
    caught('gitBranches.hasOrigin', err);
    return false;
  }
}

/**
 * Branches checked out in the repo or any linked worktree → the worktree
 * holding each: git allows a branch in one worktree only.
 */
export async function getCheckedOutBranches(cwd: string): Promise<Map<string, string>> {
  try {
    const worktrees = await listWorktrees(cwd);
    return new Map(worktrees.flatMap((w) => (w.branch ? [[w.branch, w.path] as const] : [])));
  } catch (err) {
    // Best effort — an unreadable worktree list just means nothing is flagged.
    caught('gitBranches.checkedOut', err);
    return new Map();
  }
}

/**
 * The branches the repo already knows, most recent commit first: origin's
 * remote-tracking refs, or the local branches without an origin. Never
 * fetches or packs refs: every project switch lists through here, and New
 * task's own list does the fetch. Ahead/behind only for New task's default
 * (the project's default branch when listed), so its notices are there
 * before the dialog's own fetch lands.
 */
export async function listKnownBranches(cwd: string, defaultRef?: string): Promise<BranchInfo[]> {
  const branches = await listBranchRefs(cwd, await hasOrigin(cwd));
  const shown = defaultBranch(branches, defaultRef);
  await enrichBranchesWithAheadBehind(cwd, shown ? [shown] : []);
  return branches;
}

/** Fetch from origin, then list as `listKnownBranches` does, with ahead/behind. */
export async function fetchAndListBranches(cwd: string): Promise<BranchInfo[]> {
  const origin = await hasOrigin(cwd);
  // A failed fetch still lists the local remote-tracking refs; its error
  // shows only when there is nothing to list.
  let fetchError: Error | null = null;
  if (origin) {
    // Pack loose refs first: a loose ref disagreeing with packed-refs (frequent
    // force-pushes) fails the fetch with "cannot lock ref". Best effort.
    try {
      await gitHost.exec(['pack-refs', '--all', '--prune'], {
        cwd,
        timeout: 10000,
      });
    } catch {
      // ignore — fetch will report its own error if there's a real problem
    }
    try {
      await gitHost.exec(['fetch', '--prune', 'origin'], {
        cwd,
        timeout: 30000,
      });
    } catch (err: unknown) {
      fetchError = RemoteError.of('Could not fetch from origin', err, {
        remote: await remoteUrl(cwd, runGit, 'origin'),
      });
      caught('gitBranches.fetch', fetchError, `for ${cwd}`);
    }
  }

  const branches = await listBranchRefs(cwd, origin);
  if (fetchError && branches.length === 0) throw fetchError;
  await enrichBranchesWithAheadBehind(cwd, branches.slice(0, 20));
  return branches;
}

async function listBranchRefs(cwd: string, origin: boolean): Promise<BranchInfo[]> {
  const checkedOut = await getCheckedOutBranches(cwd);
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
    const { stdout } = await gitHost.exec(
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
    const { stdout } = await gitHost.exec(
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
  } catch (err) {
    // No commits yet — no branches to list
    caught('gitBranches.list', err);
    return [];
  }
}

/** The current branch name: read from HEAD's file, from git only where that can't tell. */
export async function getCurrentBranch(cwd: string): Promise<string | null> {
  const read = readHeadBranch(cwd);
  if (read !== undefined) return read;
  try {
    const out = await git(cwd, ['branch', '--show-current']);
    return out.trim() || null;
  } catch (err) {
    caught('gitBranches.current', err);
    return null;
  }
}

/** A branch's ahead/behind its configured upstream, else origin/<branch>. */
export async function getBranchAheadBehind(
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
      caught('gitBranches.aheadBehind', error, expected ? undefined : `of ${branch}`);
    }
  }
  return { hasUpstream: false, ahead: 0, behind: 0 };
}

/** Local branch names: a remote branch without one has no ahead/behind. */
async function getLocalBranchNames(cwd: string): Promise<Set<string>> {
  try {
    const out = await git(cwd, ['branch', '--format=%(refname:short)']);
    return new Set(
      out
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean),
    );
  } catch (err) {
    caught('gitBranches.localNames', err);
    return new Set();
  }
}

/** Ahead/behind counts for the branches that exist locally, in place, best effort. */
async function enrichBranchesWithAheadBehind(cwd: string, branches: BranchInfo[]): Promise<void> {
  if (branches.length === 0) return;
  const localNames = await getLocalBranchNames(cwd);
  const slice = branches.filter((b) => localNames.has(b.name));
  const results = await Promise.allSettled(slice.map((b) => getBranchAheadBehind(cwd, b.name)));
  for (let i = 0; i < results.length; i++) {
    const r = results[i]!;
    if (r.status === 'fulfilled' && r.value.hasUpstream) {
      slice[i]!.upstream = { ahead: r.value.ahead, behind: r.value.behind };
    } else if (r.status === 'rejected') {
      caught('gitBranches.enrich', r.reason, `${slice[i]!.name} shows no ahead or behind`);
    }
  }
}

/** Check out a branch; common git errors become user-facing messages (the original as `cause`). */
export async function checkoutBranch(cwd: string, branch: string): Promise<void> {
  // `<branch> --` keeps git from reading the name as a pathspec (`.` would
  // discard unstaged changes); a leading '-' would still parse as an option.
  if (!branch || branch.startsWith('-')) {
    throw new Error(`Invalid branch name: '${branch}'`);
  }
  try {
    await git(cwd, ['checkout', branch, '--']);
  } catch (error: unknown) {
    const stderr = gitStderr(error);
    caught('gitBranches.checkout', error, `${branch} was not checked out`);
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
export async function updateBranchToRemote(cwd: string, branch: string): Promise<void> {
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
      const current = await getCurrentBranch(cwd);
      if (current !== branch) {
        throw wrapGitError(
          `Cannot update '${branch}' from remote — it's checked out in another worktree (in use by another task).`,
          error,
        );
      }
      try {
        await git(cwd, ['merge', '--ff-only', `origin/${branch}`]);
      } catch (mergeError: unknown) {
        // Anything else (local edits in the way, a merge under way) git words itself.
        if (!/not possible to fast-forward/i.test(gitStderr(mergeError))) throw mergeError;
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
export async function branchExists(cwd: string, branch: string): Promise<boolean> {
  return (await branchLocation(cwd, branch)) !== null;
}

/**
 * Where `branch` exists when it is a valid branch name: `local` first, else
 * `origin`; null when neither has it.
 */
export async function branchLocation(
  cwd: string,
  branch: string,
): Promise<'local' | 'origin' | null> {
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
    } catch (err) {
      // Not this one.
      caught('gitBranches.location', err);
    }
  }
  return null;
}

/** Whether origin has `branch`, asked of origin itself. */
export async function remoteBranchExists(cwd: string, branch: string): Promise<boolean> {
  try {
    const output = await git(cwd, ['ls-remote', '--heads', 'origin', branch]);
    return output.trim().length > 0;
  } catch (err) {
    caught('gitBranches.onRemote', err);
    return false;
  }
}
