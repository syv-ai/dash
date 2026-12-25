import { describe, it, expect, afterEach, vi } from 'vitest';
import { placeAsar } from '@shared/__tests__/helpers/asar';
import { windowsLacks } from '@shared/__tests__/helpers/platform';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync, spawn } from 'child_process';
import { once } from 'events';

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }));
// Git runs for real; the spy only sees which commands were asked for.
vi.mock('@main/services/git', async (importOriginal) => {
  const git = await importOriginal<typeof import('@main/services/git')>();
  return { ...git, runGit: vi.fn(git.runGit) };
});

import { worktreeService } from '../WorktreeService';
import { FolderKeptError } from '../folderKept';
import { runGit } from '@main/services/git';

const dirs: string[] = [];
afterEach(async () => {
  for (const d of dirs.splice(0)) await removeDir(d);
});

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

/** A clone of an origin with `main` and `feat/remote-only`, plus a local-only `feat/local`. */
function cloneWithBranches(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-wt-branch-'));
  dirs.push(root);
  const origin = path.join(root, 'origin.git');
  const seed = path.join(root, 'seed');
  git(root, 'init', '-q', '--bare', '-b', 'main', origin);
  git(root, 'init', '-q', '-b', 'main', seed);
  fs.writeFileSync(path.join(seed, 'README.md'), 'hi\n');
  git(seed, 'add', '.');
  git(seed, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init');
  git(seed, 'branch', 'feat/remote-only');
  git(seed, 'push', '-q', origin, 'main', 'feat/remote-only');
  const repo = path.join(root, 'app');
  git(root, 'clone', '-q', origin, repo);
  git(repo, 'branch', 'feat/local');
  return repo;
}

describe('WorktreeService.createWorktreeFromExistingBranch', () => {
  it('checks out a local branch as it is', async () => {
    const repo = cloneWithBranches();
    const info = await worktreeService.createWorktreeFromExistingBranch(repo, 'T', 'feat/local', {
      projectId: 'p',
    });
    expect(info.branch).toBe('feat/local');
    expect(git(info.path, 'branch', '--show-current')).toBe('feat/local');
  });

  it('creates a branch that tracks origin for one only origin has', async () => {
    const repo = cloneWithBranches();
    const info = await worktreeService.createWorktreeFromExistingBranch(
      repo,
      'T',
      'feat/remote-only',
      { projectId: 'p' },
    );
    expect(git(info.path, 'branch', '--show-current')).toBe('feat/remote-only');
    expect(git(repo, 'config', '--get', 'branch.feat/remote-only.merge')).toBe(
      'refs/heads/feat/remote-only',
    );
  });

  it('checks out the local branch when origin has one of the same name', async () => {
    const repo = cloneWithBranches();
    git(repo, 'branch', 'feat/remote-only', 'origin/feat/remote-only');
    git(repo, 'branch', '--unset-upstream', 'feat/remote-only');
    git(repo, 'checkout', '-q', 'feat/remote-only');
    fs.writeFileSync(path.join(repo, 'local.txt'), 'local\n');
    git(repo, 'add', '.');
    git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'local only');
    const localTip = git(repo, 'rev-parse', 'HEAD');
    git(repo, 'checkout', '-q', 'main');

    const info = await worktreeService.createWorktreeFromExistingBranch(
      repo,
      'T',
      'feat/remote-only',
      { projectId: 'p' },
    );
    expect(git(info.path, 'rev-parse', 'HEAD')).toBe(localTip);
    expect(() => git(repo, 'config', '--get', 'branch.feat/remote-only.merge')).toThrow();
  });

  it('refuses a branch neither has, leaving no folder behind', async () => {
    const repo = cloneWithBranches();
    await expect(
      worktreeService.createWorktreeFromExistingBranch(repo, 'T', 'nope', { projectId: 'p' }),
    ).rejects.toThrow("Branch 'nope' not found");
    const worktrees = path.join(repo, '.claude', 'worktrees');
    expect(fs.existsSync(worktrees) ? fs.readdirSync(worktrees) : []).toEqual([]);
  });
});

describe('WorktreeService.createWorktreeFromExistingBranch on a branch in use', () => {
  const create = (repo: string) =>
    worktreeService.createWorktreeFromExistingBranch(repo, 'T', 'feat/local', { projectId: 'p' });
  const bisect = (cwd: string) => {
    git(cwd, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-mx');
    git(cwd, 'bisect', 'start', 'HEAD', 'HEAD~1');
    git(cwd, 'checkout', '-q', '--detach');
  };

  it('names the worktree that bisects it', async () => {
    const repo = cloneWithBranches();
    const other = path.join(path.dirname(repo), 'other');
    git(repo, 'worktree', 'add', '-q', other, 'feat/local');
    bisect(other);
    await expect(create(repo)).rejects.toThrow(
      `Branch 'feat/local' is in use in the worktree at ${fs.realpathSync(other)}`,
    );
  });

  it("names the project's own checkout that has it", async () => {
    const repo = cloneWithBranches();
    git(repo, 'checkout', '-q', 'feat/local');
    await expect(create(repo)).rejects.toThrow(
      "Branch 'feat/local' is in use in the project's own checkout",
    );
  });
});

describe('WorktreeService.createWorktree', () => {
  it('undoes a failed add: no worktree, folder or new branch is left', async () => {
    const repo = cloneWithBranches();
    // git leaves the worktree and its branch in place when post-checkout fails.
    const hook = path.join(repo, '.git', 'hooks', 'post-checkout');
    fs.writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    const branchesBefore = git(repo, 'branch', '--list');

    await expect(
      worktreeService.createWorktree(repo, 'Half built', { baseRef: 'main', projectId: 'p' }),
    ).rejects.toThrow();

    expect(git(repo, 'worktree', 'list', '--porcelain')).not.toContain('.claude/worktrees');
    expect(fs.readdirSync(path.join(repo, '.claude', 'worktrees'))).toEqual([]);
    expect(git(repo, 'branch', '--list')).toBe(branchesBefore);
  });
});

describe('WorktreeService.removeWorktree', () => {
  it('deletes a folder git no longer lists, but not what a link in it points to', async () => {
    const repo = cloneWithBranches();
    const shared = path.join(path.dirname(repo), 'shared');
    fs.mkdirSync(shared);
    fs.writeFileSync(path.join(shared, 'keep.txt'), 'mine\n');
    const folder = path.join(repo, '.claude', 'worktrees', 'gone');
    fs.mkdirSync(folder, { recursive: true });
    // Read-only, as a tool's own files can be, and a junction: Windows makes both hard.
    fs.writeFileSync(path.join(folder, 'readonly.txt'), 'x', { mode: 0o444 });
    fs.symlinkSync(shared, path.join(folder, 'node_modules'), 'junction');

    await worktreeService.removeWorktree(repo, folder, 'feat/local');

    expect(fs.existsSync(folder)).toBe(false);
    expect(fs.readFileSync(path.join(shared, 'keep.txt'), 'utf8')).toBe('mine\n');
  });

  /** The branches of `repo`, and the names of the task folders git has registered for it. */
  const left = (repo: string) => ({
    branches: git(repo, 'branch', '--format=%(refname:short)').split('\n'),
    worktrees: git(repo, 'worktree', 'list', '--porcelain')
      .split('\n')
      .filter((l) => l.startsWith('worktree ') && l.includes('/worktrees/'))
      .map((l) => path.posix.basename(l)),
  });

  const addTask = (repo: string, name: string, ...args: string[]) => {
    const folder = path.join(repo, '.claude', 'worktrees', name);
    git(repo, 'worktree', 'add', '-q', ...args, folder);
    return folder;
  };

  it("removes a task's folder, its branch and git's entry for it", async () => {
    const repo = cloneWithBranches();
    const folder = addTask(repo, 'task-1', '-b', 'task-1');

    await worktreeService.removeWorktree(repo, folder, 'task-1');

    expect(fs.existsSync(folder)).toBe(false);
    expect(left(repo)).toEqual({ branches: ['feat/local', 'main'], worktrees: [] });
  });

  it('removes one with a detached HEAD the same way', async () => {
    const repo = cloneWithBranches();
    const folder = addTask(repo, 'task-1', '-b', 'task-1');
    git(folder, 'checkout', '-q', '--detach');

    await worktreeService.removeWorktree(repo, folder, 'task-1');

    expect(left(repo)).toEqual({ branches: ['feat/local', 'main'], worktrees: [] });
  });

  it('removes one of a project reached through a link, its folder already gone or not', async () => {
    const repo = cloneWithBranches();
    const link = path.join(path.dirname(repo), 'link');
    fs.symlinkSync(repo, link, 'junction');
    const there = addTask(link, 'there', '-b', 'there');
    const gone = addTask(link, 'gone', '-b', 'gone');
    await removeDir(gone);

    // The gone one first: the other's removal prunes its entry.
    await worktreeService.removeWorktree(link, gone, 'gone');
    await worktreeService.removeWorktree(link, there, 'there');

    expect(left(repo)).toEqual({ branches: ['feat/local', 'main'], worktrees: [] });
  });

  it("takes a folder git doesn't list for no worktree, though its path begins another's", async () => {
    const repo = cloneWithBranches();
    addTask(repo, 'task-12', '-b', 'task-12');
    const stray = path.join(repo, '.claude', 'worktrees', 'task-1');
    fs.mkdirSync(stray);

    await worktreeService.removeWorktree(repo, stray, 'task-1');

    expect(fs.existsSync(stray)).toBe(false);
    expect(left(repo)).toEqual({
      branches: ['feat/local', 'main', 'task-12'],
      worktrees: ['task-12'],
    });
  });

  it('leaves what a link in the worktree points to', async () => {
    const repo = cloneWithBranches();
    const shared = path.join(path.dirname(repo), 'shared');
    fs.mkdirSync(shared);
    fs.writeFileSync(path.join(shared, 'keep.txt'), 'mine\n');
    const folder = addTask(repo, 'task-1', '-b', 'task-1');
    fs.symlinkSync(shared, path.join(folder, 'node_modules'), 'junction');

    await worktreeService.removeWorktree(repo, folder, 'task-1');

    expect(fs.readFileSync(path.join(shared, 'keep.txt'), 'utf8')).toBe('mine\n');
    expect(fs.existsSync(folder)).toBe(false);
    expect(left(repo)).toEqual({ branches: ['feat/local', 'main'], worktrees: [] });
  });

  it('removes one with an .asar in it, as every checkout with Electron installed has', async () => {
    const repo = cloneWithBranches();
    const folder = addTask(repo, 'task-1', '-b', 'task-1');
    const dist = path.join(folder, 'node_modules', 'electron', 'dist');
    fs.mkdirSync(dist, { recursive: true });
    placeAsar(path.join(dist, 'default_app.asar'));

    await worktreeService.removeWorktree(repo, folder, 'task-1');

    expect(fs.existsSync(folder)).toBe(false);
    expect(left(repo)).toEqual({ branches: ['feat/local', 'main'], worktrees: [] });
  });

  it("leaves another task's worktree that the task's folder is a link to", async () => {
    const repo = cloneWithBranches();
    const two = addTask(repo, 'two', '-b', 'two');
    const one = path.join(path.dirname(two), 'one');
    fs.symlinkSync(two, one, 'junction');

    await worktreeService.removeWorktree(repo, one, 'one');

    expect(fs.existsSync(one)).toBe(false);
    expect(fs.existsSync(path.join(two, 'README.md'))).toBe(true);
    expect(left(repo).worktrees).toEqual(['two']);
  });

  it('deletes the branch of one whose entry git has pruned, unless another worktree has it', async () => {
    const repo = cloneWithBranches();
    const free = addTask(repo, 'free', '-b', 'free');
    const held = addTask(repo, 'held', '-b', 'held');
    const kept = addTask(repo, 'kept', '-b', 'kept');
    for (const folder of [free, held, kept]) await removeDir(folder);
    git(repo, 'worktree', 'prune');
    git(repo, 'checkout', '-q', 'held');

    await worktreeService.removeWorktree(repo, free, 'free');
    await worktreeService.removeWorktree(repo, held, 'held');
    await worktreeService.removeWorktree(repo, kept, 'kept', { deleteLocalBranch: false });

    expect(left(repo).branches).toEqual(['feat/local', 'held', 'kept', 'main']);
  });

  describe('a branch another worktree has, on the remote as here', () => {
    const commit = (cwd: string, text: string) => {
      fs.writeFileSync(path.join(cwd, 'README.md'), `${text}\n`);
      git(cwd, 'commit', '-qam', text);
    };
    /** Stops `args`, a rebase, on its conflict. */
    const stopsAt = (cwd: string, ...args: string[]) =>
      expect(() => git(cwd, ...args)).toThrow(/conflict|could not apply|failed to merge/i);

    /** How a worktree comes to have branch `task-1`, which `main` conflicts with. */
    const ways: Record<string, (cwd: string) => void> = {
      'checked out': (cwd) => git(cwd, 'checkout', '-q', 'task-1'),
      'in a rebase': (cwd) => {
        git(cwd, 'checkout', '-q', 'task-1');
        stopsAt(cwd, 'rebase', 'origin/ahead');
      },
      'in a rebase that applies patches': (cwd) => {
        git(cwd, 'checkout', '-q', 'task-1');
        stopsAt(cwd, 'rebase', '--apply', 'origin/ahead');
      },
      'in the rebase of a branch on top of it': (cwd) => {
        git(cwd, 'checkout', '-q', '-b', 'on-top', 'task-1');
        commit(cwd, 'on top');
        stopsAt(cwd, 'rebase', '--update-refs', 'origin/ahead');
      },
      'in a bisect': (cwd) => {
        git(cwd, 'checkout', '-q', 'task-1');
        git(cwd, 'bisect', 'start', 'HEAD', 'HEAD~1');
        git(cwd, 'checkout', '-q', '--detach');
      },
    };

    /** A repo whose `task-1` is pushed, its own worktree `task`, and the branches origin has. */
    const pushedTask = () => {
      const repo = cloneWithBranches();
      git(repo, 'config', 'user.email', 't@t');
      git(repo, 'config', 'user.name', 't');
      git(repo, 'checkout', '-q', '-b', 'ahead');
      commit(repo, 'ahead');
      git(repo, 'push', '-q', '-u', 'origin', 'ahead');
      git(repo, 'checkout', '-q', 'main');
      const task = addTask(repo, 'task-1', '-b', 'task-1');
      commit(task, 'task');
      git(task, 'push', '-q', '-u', 'origin', 'task-1');
      const onOrigin = () =>
        git(repo, 'ls-remote', '--heads', 'origin')
          .replace(/^.*refs\/heads\//gm, '')
          .split('\n');
      return { repo, task, onOrigin };
    };
    const pushes = () => vi.mocked(runGit).mock.calls.filter(([, args]) => args[0] === 'push');
    const flags = {
      'local and remote': { deleteLocalBranch: true, deleteRemoteBranch: true },
      'remote only': { deleteLocalBranch: false, deleteRemoteBranch: true },
    };

    const cases = [
      ...['checked out', 'in a rebase'].flatMap((way) =>
        (['pruned', 'registered'] as const).flatMap((entry) => [
          { way, entry, asked: 'local and remote' as const },
          { way, entry, asked: 'remote only' as const },
        ]),
      ),
      ...[
        'in a rebase that applies patches',
        'in the rebase of a branch on top of it',
        'in a bisect',
      ].map((way) => ({ way, entry: 'registered' as const, asked: 'remote only' as const })),
    ];
    it.each(cases)('stays: $way, the entry $entry, $asked asked', async ({ way, entry, asked }) => {
      const { repo, task, onOrigin } = pushedTask();
      if (entry === 'pruned') {
        await removeDir(task);
        git(repo, 'worktree', 'prune');
      } else {
        // The task's own worktree has moved off its branch, so another could take it.
        git(task, 'checkout', '-q', '--detach');
      }
      ways[way]!(addTask(repo, 'other', '--detach'));
      vi.mocked(runGit).mockClear();

      await worktreeService.removeWorktree(repo, task, 'task-1', flags[asked]);

      // The push isn't waited for, so that none began is what shows origin's is safe.
      expect(pushes()).toEqual([]);
      expect(left(repo).branches).toContain('task-1');
      expect(onOrigin()).toContain('task-1');
    });

    it.each(['local and remote', 'remote only'] as const)(
      'goes once no other has it, its own in a rebase or not: %s',
      async (asked) => {
        const { repo, task, onOrigin } = pushedTask();
        stopsAt(task, 'rebase', 'origin/ahead');
        addTask(repo, 'other', '--detach');

        await worktreeService.removeWorktree(repo, task, 'task-1', flags[asked]);

        await vi.waitFor(() => expect(onOrigin()).not.toContain('task-1'), { timeout: 10_000 });
        expect(left(repo).branches.includes('task-1')).toBe(asked === 'remote only');
      },
    );

    it('goes where only what a finished bisect left behind names it', async () => {
      const { repo, task, onOrigin } = pushedTask();
      git(task, 'checkout', '-q', '--detach');
      const other = addTask(repo, 'other', '--detach');
      ways['in a bisect']!(other);
      fs.rmSync(path.resolve(other, git(other, 'rev-parse', '--git-path', 'BISECT_LOG')));

      await worktreeService.removeWorktree(repo, task, 'task-1', flags['local and remote']);

      await vi.waitFor(() => expect(onOrigin()).not.toContain('task-1'), { timeout: 10_000 });
      expect(left(repo).branches).not.toContain('task-1');
    });

    it('stays with a locked worktree in a rebase whose folder is not there now', async () => {
      const { repo, task } = pushedTask();
      git(task, 'checkout', '-q', '--detach');
      const other = addTask(repo, 'other', '--detach');
      ways['in a rebase']!(other);
      git(repo, 'worktree', 'lock', other);
      await removeDir(other);
      vi.mocked(runGit).mockClear();

      await worktreeService.removeWorktree(repo, task, 'task-1', flags['remote only']);

      expect(pushes()).toEqual([]);
    });
  });

  it('removes a locked one, entry and branch included', async () => {
    const repo = cloneWithBranches();
    const folder = addTask(repo, 'task-1', '-b', 'task-1');
    git(repo, 'worktree', 'lock', folder);

    await worktreeService.removeWorktree(repo, folder, 'task-1');

    expect(fs.existsSync(folder)).toBe(false);
    expect(left(repo)).toEqual({ branches: ['feat/local', 'main'], worktrees: [] });
  });

  /** What `removeWorktree` says stays of `folder`. */
  const keptOf = async (repo: string, folder: string, branch: string, options = {}) => {
    const err: unknown = await worktreeService
      .removeWorktree(repo, folder, branch, options)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FolderKeptError);
    return (err as FolderKeptError).kept;
  };

  // Windows alone refuses to delete the folder a program runs in.
  it.runIf(process.platform === 'win32')('says a folder a program runs in stays', async () => {
    const repo = cloneWithBranches();
    const folder = addTask(repo, 'task-1', '-b', 'task-1');
    const inIt = spawn(process.execPath, ['-e', 'console.log(1); setInterval(() => {}, 1000)'], {
      cwd: folder,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    try {
      await once(inIt.stdout, 'data');
      expect(await keptOf(repo, folder, 'task-1')).toEqual({
        path: folder,
        reason: expect.stringMatching(/^Something still uses the folder/),
        branch: 'task-1',
      });
    } finally {
      const ended = once(inIt, 'exit');
      inIt.kill();
      await ended;
    }
  });

  it.skipIf(windowsLacks('file modes'))(
    "keeps the entry and the branch when the folder can't be deleted, and says so",
    async () => {
      const repo = cloneWithBranches();
      const folder = addTask(repo, 'task-1', '-b', 'task-1');
      const stuck = path.join(folder, 'stuck');
      fs.mkdirSync(stuck);
      fs.writeFileSync(path.join(stuck, 'a.txt'), 'a\n');
      fs.chmodSync(stuck, 0o555);
      try {
        const reason = "Dash isn't allowed to delete a.txt.";
        const kept = { path: folder, reason, branch: 'task-1' };
        expect(await keptOf(repo, folder, 'task-1')).toEqual(kept);
        // Not of one that was to stay, or is gone already.
        const branch = null;
        const keepsBranches = { deleteLocalBranch: false, deleteRemoteBranch: false };
        expect(await keptOf(repo, folder, 'task-1', keepsBranches)).toEqual({ ...kept, branch });
        expect(await keptOf(repo, folder, 'gone')).toEqual({ ...kept, branch });
        expect(left(repo)).toEqual({
          branches: ['feat/local', 'main', 'task-1'],
          worktrees: ['task-1'],
        });
      } finally {
        fs.chmodSync(stuck, 0o755);
      }
    },
  );

  it("refuses the repository's main checkout, though the project is another worktree", async () => {
    const repo = cloneWithBranches();
    const project = addTask(repo, 'project', '-b', 'project');

    await expect(worktreeService.removeWorktree(project, repo, 'main')).rejects.toThrow(
      /main checkout/,
    );

    expect(fs.existsSync(path.join(repo, 'README.md'))).toBe(true);
  });

  it("deletes the task's branch on origin, unless another worktree has it checked out", async () => {
    const repo = cloneWithBranches();
    const onOrigin = () => git(repo, 'ls-remote', '--heads', 'origin');
    const free = addTask(repo, 'free', '-b', 'free');
    git(free, 'push', '-q', '-u', 'origin', 'free');
    const held = addTask(repo, 'held', '-b', 'held');
    git(held, 'push', '-q', '-u', 'origin', 'held');
    git(held, 'checkout', '-q', '--detach');
    git(repo, 'checkout', '-q', 'held');

    // The held one first: the push that would delete it isn't waited for.
    await worktreeService.removeWorktree(repo, held, 'held');
    await worktreeService.removeWorktree(repo, free, 'free');

    await vi.waitFor(() => expect(onOrigin()).not.toContain('refs/heads/free'), 10_000);
    expect(onOrigin()).toContain('refs/heads/held');
    expect(left(repo)).toEqual({ branches: ['feat/local', 'held', 'main'], worktrees: [] });
  });
});
