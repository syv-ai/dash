import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  branchLocation,
  getBranchAheadBehind,
  remoteBranchExists,
  updateBranchToRemote,
} from '../gitBranches';
import { isCommitOnRemote, pushBranch } from '../gitCommit';
import { detectRepo, ensureGitExcluded, getOriginUrl, initGitRepo } from '../gitRepo';

/**
 * Real git: a bare origin with `main`, cloned as `repo` (the one under test)
 * and as `other` (someone else pushing); and a plain folder. Each test leaves
 * `repo` at origin's main.
 */
let root: string;
let origin: string;
let repo: string;
let other: string;
let plain: string;
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const commit = (cwd: string, message: string) =>
  git(
    cwd,
    '-c',
    'user.name=t',
    '-c',
    'user.email=t@t',
    'commit',
    '-q',
    '--allow-empty',
    '-m',
    message,
  );
/** A commit on origin's `branch` (from main when origin lacks it) that `repo` hasn't fetched. */
const pushElsewhere = (message: string, branch = 'main') => {
  git(other, 'fetch', '-q');
  const known = git(other, 'branch', '-r', '--list', `origin/${branch}`) !== '';
  git(other, 'checkout', '-q', '-B', branch, known ? `origin/${branch}` : 'origin/main');
  commit(other, message);
  git(other, 'push', '-q', 'origin', branch);
};

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-git-repo-'));
  origin = path.join(root, 'origin.git');
  git(root, 'init', '-q', '--bare', '-b', 'main', origin);
  git(root, 'clone', '-q', origin, 'other');
  other = path.join(root, 'other');
  git(other, 'checkout', '-q', '-b', 'main');
  commit(other, 'base');
  git(other, 'push', '-q', '-u', 'origin', 'main');
  git(root, 'clone', '-q', origin, 'repo');
  repo = path.join(root, 'repo');
  plain = path.join(root, 'plain');
  fs.mkdirSync(plain);
});

afterEach(() => {
  git(repo, 'checkout', '-q', 'main');
  git(repo, 'fetch', '-q');
  git(repo, 'reset', '-q', '--hard', 'origin/main');
});

afterAll(() => removeDir(root));

describe('detectRepo and initGitRepo', () => {
  it("reads a clone's origin and branch, and a plain folder as no repository", async () => {
    const { remote, ...detected } = await detectRepo(repo);
    expect(detected).toEqual({ isGitRepo: true, branch: 'main' });
    expect(path.normalize(remote!)).toBe(origin);
    expect(await detectRepo(plain)).toEqual({
      isGitRepo: false,
      remote: null,
      branch: null,
    });
  });

  it('makes a plain folder a repository with no remote', async () => {
    const fresh = path.join(root, 'fresh');
    fs.mkdirSync(fresh);
    await initGitRepo(fresh);
    expect(await detectRepo(fresh)).toMatchObject({ isGitRepo: true, remote: null });
  });
});

describe('origin reads', () => {
  it("reads origin's URL, null without a remote or a repository", async () => {
    expect(path.normalize((await getOriginUrl(repo))!)).toBe(origin);
    expect(await getOriginUrl(origin)).toBeNull();
    expect(await getOriginUrl(plain)).toBeNull();
  });

  it('knows whether a remote-tracking branch holds a commit', async () => {
    expect(await isCommitOnRemote(repo, git(repo, 'rev-parse', 'HEAD'))).toBe(true);
    commit(repo, 'local');
    expect(await isCommitOnRemote(repo, git(repo, 'rev-parse', 'HEAD'))).toBe(false);
  });

  it('asks origin whether it has a branch', async () => {
    expect(await remoteBranchExists(repo, 'main')).toBe(true);
    expect(await remoteBranchExists(repo, 'nope')).toBe(false);
    expect(await remoteBranchExists(plain, 'main')).toBe(false);
  });

  it('places a branch locally first, then on origin, null for neither or a bad name', async () => {
    pushElsewhere('remote only', 'remote-only');
    git(repo, 'fetch', '-q');
    expect(await branchLocation(repo, 'main')).toBe('local');
    expect(await branchLocation(repo, 'remote-only')).toBe('origin');
    expect(await branchLocation(repo, 'nope')).toBeNull();
    expect(await branchLocation(repo, 'bad..name')).toBeNull();
  });
});

describe('getBranchAheadBehind', () => {
  it('counts against the upstream, and reads no upstream as none', async () => {
    commit(repo, 'ahead');
    expect(await getBranchAheadBehind(repo, 'main')).toEqual({
      hasUpstream: true,
      ahead: 1,
      behind: 0,
    });
    git(repo, 'branch', '-f', 'lonely');
    expect(await getBranchAheadBehind(repo, 'lonely')).toEqual({
      hasUpstream: false,
      ahead: 0,
      behind: 0,
    });
  });
});

describe('pushBranch', () => {
  it('pushes the branch to its upstream', async () => {
    commit(repo, 'pushed');
    await pushBranch(repo);
    expect(git(origin, 'rev-parse', 'main')).toBe(git(repo, 'rev-parse', 'HEAD'));
  });

  it('throws a RemoteError naming the push when the remote refuses', async () => {
    pushElsewhere('elsewhere');
    commit(repo, 'diverged');
    await expect(pushBranch(repo)).rejects.toMatchObject({
      name: 'RemoteError',
      message: expect.stringMatching(/^Could not push/),
    });
  });
});

describe('updateBranchToRemote', () => {
  it("fast-forwards a branch that isn't checked out", async () => {
    git(repo, 'branch', '-f', 'follow', 'origin/main');
    pushElsewhere('new on follow', 'follow');
    await updateBranchToRemote(repo, 'follow');
    expect(git(repo, 'rev-parse', 'follow')).toBe(git(origin, 'rev-parse', 'follow'));
  });

  it('fast-forwards the checked-out branch in place', async () => {
    pushElsewhere('new on main');
    await updateBranchToRemote(repo, 'main');
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(git(origin, 'rev-parse', 'main'));
  });

  it('refuses a diverged branch', async () => {
    commit(repo, 'mine');
    pushElsewhere('theirs');
    await expect(updateBranchToRemote(repo, 'main')).rejects.toMatchObject({
      // Telemetry withholds the branch's name by this one.
      name: 'CommandError',
      message: "Cannot update 'main' from remote — it has diverged from origin/main.",
    });
  });

  it("says in git's words why it can't update, where the branch hasn't diverged", async () => {
    git(other, 'fetch', '-q');
    git(other, 'checkout', '-q', '-B', 'main', 'origin/main');
    fs.writeFileSync(path.join(other, 'mine.txt'), 'theirs\n');
    git(other, 'add', 'mine.txt');
    commit(other, 'theirs');
    git(other, 'push', '-q', 'origin', 'main');
    const mine = path.join(repo, 'mine.txt');
    fs.writeFileSync(mine, 'mine\n');
    try {
      const failure = await updateBranchToRemote(repo, 'main').catch((e: unknown) => e as Error);
      expect(failure).toMatchObject({
        message: expect.stringMatching(/^error: .* would be overwritten by merge:\n\s+mine\.txt/),
      });
      expect((failure as Error).message).not.toContain('diverged');
    } finally {
      fs.rmSync(mine);
    }
  });

  describe('of a branch it cannot move', () => {
    const bisect = (cwd: string) => {
      git(cwd, 'bisect', 'start', 'HEAD', 'HEAD~1');
      git(cwd, 'checkout', '-q', '--detach');
    };
    /** `repo` one commit behind origin on `branch`, which has a commit to bisect. */
    const behind = (branch: string) => {
      pushElsewhere('first', branch);
      git(repo, 'fetch', '-q');
      git(repo, 'branch', '-f', branch, `origin/${branch}`);
      pushElsewhere('second', branch);
    };

    it('names the worktree that has it checked out, or bisects it', async () => {
      behind('elsewhere');
      const wt = path.join(root, 'wt-elsewhere');
      git(repo, 'worktree', 'add', '-q', wt, 'elsewhere');
      const message = `Cannot update 'elsewhere' from remote — it is in use in the worktree at ${fs.realpathSync(wt)}.`;
      try {
        await expect(updateBranchToRemote(repo, 'elsewhere')).rejects.toMatchObject({ message });
        bisect(wt);
        await expect(updateBranchToRemote(repo, 'elsewhere')).rejects.toMatchObject({ message });
      } finally {
        git(repo, 'worktree', 'remove', '--force', wt);
      }
    });

    it("names the project's own checkout while that bisects it", async () => {
      behind('own');
      git(repo, 'checkout', '-q', 'own');
      bisect(repo);
      try {
        await expect(updateBranchToRemote(repo, 'own')).rejects.toMatchObject({
          message: "Cannot update 'own' from remote — it is in use in the project's own checkout.",
        });
      } finally {
        git(repo, 'bisect', 'reset');
      }
    });
  });

  it('throws a RemoteError for a branch origin lacks', async () => {
    await expect(updateBranchToRemote(repo, 'nope')).rejects.toMatchObject({
      name: 'RemoteError',
      message: expect.stringMatching(/^Could not fetch nope from origin/),
    });
  });
});

describe('ensureGitExcluded', () => {
  it("adds an entry to the repo's info/exclude once, from a linked worktree too", async () => {
    const wt = path.join(root, 'wt-excluded');
    git(repo, 'worktree', 'add', '-q', '-b', 'excluded', wt);
    const exclude = path.join(repo, '.git', 'info', 'exclude');
    try {
      await ensureGitExcluded(wt, '.dash-scratch/');
      await ensureGitExcluded(repo, '.dash-scratch/');
      expect(fs.readFileSync(exclude, 'utf8').match(/^\.dash-scratch\/$/gm)).toHaveLength(1);
    } finally {
      git(repo, 'worktree', 'remove', '--force', wt);
    }
  });

  it('throws outside a repository', async () => {
    await expect(ensureGitExcluded(plain, 'x')).rejects.toThrow();
  });
});
