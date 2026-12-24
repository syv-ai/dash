import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
import { execFileSync } from 'child_process';
import { mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import {
  checkoutVsHead,
  ensureCommits,
  fetchOriginBranch,
  pushUrl,
  filesAtCommit,
  localDiffStat,
  parseRawNumstat,
  prLocalStats,
} from '../localCommits';
import { runGit, type RunGit } from '../gitCommand';

let repo: string;
let head: string;
const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();

beforeAll(() => {
  repo = mkdtempSync(path.join(tmpdir(), 'dash-localcommits-'));
  git('init', '-q');
  git('config', 'user.email', 't@t');
  git('config', 'user.name', 't');
  writeFileSync(path.join(repo, 'a.txt'), 'a\n');
  git('add', '.');
  git('commit', '-qm', 'one');
  head = git('rev-parse', 'HEAD');
});
afterAll(() => removeDir(repo));

function recording(): { run: RunGit; calls: string[][] } {
  const calls: string[][] = [];
  return {
    calls,
    run: (cwd, args, t) => {
      calls.push(args);
      return runGit(cwd, args, t);
    },
  };
}

describe('ensureCommits', () => {
  it('fetches nothing when every commit is present', async () => {
    const { run, calls } = recording();
    await ensureCommits(repo, [head, head], run);
    expect(calls.some((a) => a[0] === 'fetch')).toBe(false);
  });

  it('fetches the missing ones by sha, and says so when that fails', async () => {
    const { run, calls } = recording();
    const missing = 'f'.repeat(40);
    await expect(ensureCommits(repo, [head, missing], run)).rejects.toThrow(
      /^Could not fetch ffffffff from origin: 'origin' does not appear to be a git repository$/,
    );
    expect(calls.find((a) => a[0] === 'fetch')).toEqual(['fetch', '--no-tags', 'origin', missing]);
  });
});

describe('ensureCommits, falling back to a PR ref', () => {
  /** A checkout where `sha` arrives only with `ref`'s fetch. */
  function forge(sha: string, ref: string): { run: RunGit; fetches: string[][] } {
    let present = false;
    const fetches: string[][] = [];
    return {
      fetches,
      run: async (_cwd, args) => {
        if (args[0] === 'cat-file') {
          if (present) return '';
          throw new Error('missing');
        }
        if (args[0] === 'fetch') {
          fetches.push(args.slice(3));
          if (args.includes(ref)) present = true;
          else throw new Error('not our ref');
        }
        return '';
      },
    };
  }

  it("fetches the PR's ref when the forge won't serve the sha itself", async () => {
    const sha = 'a'.repeat(40);
    const { run, fetches } = forge(sha, 'refs/pull/7/merge');
    await ensureCommits('/wt', [sha], run, ['refs/pull/7/merge']);
    expect(fetches).toEqual([[sha], ['refs/pull/7/merge']]);
  });

  it('still says so when neither holds it', async () => {
    const sha = 'b'.repeat(40);
    const { run } = forge(sha, 'refs/pull/9/merge');
    await expect(ensureCommits('/wt', [sha], run, ['refs/pull/7/merge'])).rejects.toThrow(
      "Could not fetch bbbbbbbb: origin doesn't have it",
    );
  });
});

describe("ensureCommits, saying why origin wouldn't give it", () => {
  const sha = '94eb2120' + 'c'.repeat(32);
  /** A checkout that never gets `sha`; each fetch fails with the next of
   *  `stderrs`, or succeeds where that is null. */
  const origin =
    (...stderrs: (string | null)[]): RunGit =>
    async (_cwd, args) => {
      if (args[0] === 'cat-file') throw new Error('missing');
      if (args[0] === 'ls-remote') return 'git@ssh.dev.azure.com:v3/org/proj/repo\n';
      if (args[0] !== 'fetch') return '';
      const stderr = stderrs.shift();
      if (stderr == null) return '';
      throw Object.assign(new Error(`Command failed: git ${args.join(' ')}\n${stderr}`), {
        stderr,
      });
    };

  const EXPIRED_KEY = [
    'remote: Authentication failed: your SSH key has expired. To restore access, visit https://aka.ms/ado-ssh-public-key-expired',
    'fatal: Could not read from remote repository.',
    '',
    'Please make sure you have the correct access rights',
    'and the repository exists.',
  ].join('\n');

  it("says what is wrong and what to do, on one line, with Dash's link for the fix", async () => {
    const err = await ensureCommits('/wt', [sha], origin(EXPIRED_KEY, EXPIRED_KEY), [
      'refs/pull/7/merge',
    ]).catch((e: unknown) => e);
    expect(err).toMatchObject({
      code: 'REMOTE',
      message:
        'Could not fetch 94eb2120 from origin: Your Azure DevOps SSH key has expired. Add a new one in Azure DevOps → User settings → SSH public keys.',
      link: 'https://aka.ms/ado-ssh-public-key-expired',
    });
  });

  it("checks SSH against origin's own URL when Azure DevOps names no host", async () => {
    await expect(
      ensureCommits('/wt', [sha], origin('remote: Public key authentication failed.')),
    ).rejects.toThrow('(ssh -T git@ssh.dev.azure.com)');
  });

  it("prefers the fallback's reason when the fetch by sha only says origin won't serve it", async () => {
    await expect(
      ensureCommits(
        '/wt',
        [sha],
        origin(
          `fatal: remote error: upload-pack: not our ref ${sha}`,
          'ssh: Could not resolve hostname ssh.dev.azure.com: nodename nor servname provided, or not known',
        ),
        ['refs/pull/7/merge'],
      ),
    ).rejects.toThrow(
      "Could not fetch 94eb2120 from origin: Git couldn't reach ssh.dev.azure.com. Check your network connection.",
    );
  });

  it("says origin doesn't have it when every fetch succeeded", async () => {
    await expect(
      ensureCommits('/wt', [sha], origin(null, null), ['refs/pull/7/merge']),
    ).rejects.toMatchObject({
      code: 'NOT_FOUND',
      message: "Could not fetch 94eb2120: origin doesn't have it",
    });
  });

  it("says origin doesn't have it when it only refused the sha", async () => {
    await expect(
      ensureCommits('/wt', [sha], origin(`fatal: remote error: upload-pack: not our ref ${sha}`)),
    ).rejects.toThrow("Could not fetch 94eb2120: origin doesn't have it");
  });

  it('says a fetch timed out rather than that origin lacks the commit', async () => {
    const run: RunGit = async (_cwd, args) => {
      if (args[0] === 'cat-file') throw new Error('missing');
      throw Object.assign(new Error('Command failed: git fetch'), { stderr: '', killed: true });
    };
    await expect(ensureCommits('/wt', [sha], run)).rejects.toThrow(
      'Could not fetch 94eb2120 from origin: Git took too long talking to the remote.',
    );
  });

  it("masks credentials in a URL git's own line names", async () => {
    await expect(
      ensureCommits(
        '/wt',
        [sha],
        origin("fatal: unexpected reply from 'https://me:s3cr3t-pat@dev.azure.com/org/p/_git/r/'"),
      ),
    ).rejects.toThrow(
      "Could not fetch 94eb2120 from origin: unexpected reply from 'https://***@dev.azure.com/org/p/_git/r/'",
    );
  });
});

describe('pushUrl', () => {
  /** A checkout whose git config holds `config`, on branch `feature`. */
  const checkout =
    (config: Record<string, string>): RunGit =>
    async (_cwd, args) => {
      if (args[0] === 'symbolic-ref') return 'feature\n';
      if (args[0] === 'config' && args[2]! in config) return `${config[args[2]!]}\n`;
      if (args[0] === 'ls-remote') return `url-of-${args[2]}\n`;
      throw new Error('unset');
    };

  it('names the push URL of the remote a plain push goes to', async () => {
    expect(
      await pushUrl(
        '/wt',
        checkout({
          'branch.feature.remote': 'upstream',
          'remote.upstream.pushurl': 'git@github.com:me/r.git',
        }),
      ),
    ).toBe('git@github.com:me/r.git');
    expect(
      await pushUrl(
        '/wt',
        checkout({ 'branch.feature.remote': 'upstream', 'branch.feature.pushRemote': 'fork' }),
      ),
    ).toBe('url-of-fork');
  });

  it("falls back to origin's URL", async () => {
    expect(await pushUrl('/wt', checkout({}))).toBe('url-of-origin');
  });
});

describe('fetchOriginBranch', () => {
  it('says why origin refused the branch', async () => {
    const run: RunGit = async () => {
      throw Object.assign(new Error('Command failed'), {
        stderr:
          'git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.',
      });
    };
    await expect(fetchOriginBranch('/wt', 'feature/x', run)).rejects.toThrow(
      "Could not fetch feature/x from origin: Git couldn't sign in to github.com over SSH.",
    );
  });
});

describe('checkoutVsHead', () => {
  it('says whether HEAD is the PR head, and counts the commits either side lacks', async () => {
    expect(await checkoutVsHead(repo, head)).toEqual({ atHead: true, ahead: 0, behind: 0 });
    git('commit', '-q', '--allow-empty', '-m', 'local 1');
    git('commit', '-q', '--allow-empty', '-m', 'local 2');
    expect(await checkoutVsHead(repo, head)).toEqual({ atHead: false, ahead: 2, behind: 0 });
    const tip = git('rev-parse', 'HEAD');
    git('reset', '-q', '--hard', head);
    expect(await checkoutVsHead(repo, tip)).toEqual({ atHead: false, ahead: 0, behind: 2 });
  });

  it('is null for a head not in the checkout', async () => {
    expect(await checkoutVsHead(repo, 'f'.repeat(40))).toBeNull();
  });
});

describe('filesAtCommit', () => {
  it('returns the paths that exist in the commit', async () => {
    expect(await filesAtCommit(repo, head, ['a.txt', 'gone.txt'])).toEqual(new Set(['a.txt']));
    expect(await filesAtCommit(repo, head, [])).toEqual(new Set());
  });
});

describe('prLocalStats', () => {
  let base: string;
  let prHead: string;
  let baseTip: string;

  beforeAll(() => {
    const write = (f: string, text: string | Buffer) => writeFileSync(path.join(repo, f), text);
    write('keep.txt', 'one\ntwo\nthree\n');
    write('drop.txt', 'bye\n');
    write('move.txt', 'line 1\nline 2\nline 3\nline 4\nline 5\n');
    git('add', '.');
    git('commit', '-qm', 'base');
    base = git('rev-parse', 'HEAD');

    git('checkout', '-qb', 'pr');
    write('keep.txt', 'one\n2\nthree\nfour\n');
    git('rm', '-q', 'drop.txt');
    git('mv', 'move.txt', 'moved.txt');
    write('new file.bin', Buffer.from([0, 1, 2, 0]));
    git('add', '.');
    git('commit', '-qm', 'pr 1');
    write('more.txt', 'x\n');
    git('add', '.');
    git('commit', '-qm', 'pr 2');
    prHead = git('rev-parse', 'HEAD');

    // The base branch moves on by three commits; the forge names its tip.
    git('checkout', '-q', base);
    for (const n of [1, 2, 3]) git('commit', '-q', '--allow-empty', '-m', `main ${n}`);
    baseTip = git('rev-parse', 'HEAD');
    git('checkout', '-q', 'pr');
  });

  it("lists the PR's files with status, line counts and head blob, and counts commits", async () => {
    const stats = await prLocalStats(repo, { base, head: prHead, baseTip });
    const blob = (f: string) => git('rev-parse', `${prHead}:${f}`);
    expect(stats.commits).toBe(2);
    expect(stats.behindBase).toBe(3);
    expect(stats.files.sort((a, b) => a.path.localeCompare(b.path))).toEqual([
      { path: 'drop.txt', status: 'deleted', additions: 0, deletions: 1, blob: null },
      { path: 'keep.txt', status: 'modified', additions: 2, deletions: 1, blob: blob('keep.txt') },
      { path: 'more.txt', status: 'added', additions: 1, deletions: 0, blob: blob('more.txt') },
      {
        path: 'moved.txt',
        status: 'renamed',
        oldPath: 'move.txt',
        additions: 0,
        deletions: 0,
        blob: blob('moved.txt'),
      },
      {
        path: 'new file.bin',
        status: 'added',
        additions: 0,
        deletions: 0,
        blob: blob('new file.bin'),
      },
    ]);
  });

  it("says null behind base when the base tip isn't known", async () => {
    const stats = await prLocalStats(repo, { base, head: prHead, baseTip: null });
    expect(stats.behindBase).toBeNull();
    const missing = await prLocalStats(repo, { base, head: prHead, baseTip: 'f'.repeat(40) });
    expect(missing.behindBase).toBeNull();
  });

  it('tolerates empty output', () => {
    expect(parseRawNumstat('')).toEqual([]);
  });
});

describe('localDiffStat', () => {
  it('counts the lines a head changed since its merge-base with the target, from local git', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'dash-diffstat-'));
    const g = (...args: string[]) =>
      execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
    try {
      g('init', '-q');
      g('config', 'user.email', 't@t');
      g('config', 'user.name', 't');
      writeFileSync(path.join(dir, 'f.txt'), 'a\nb\nc\n');
      g('add', '.');
      g('commit', '-qm', 'base');
      const target0 = g('rev-parse', 'HEAD');
      g('checkout', '-qb', 'pr');
      writeFileSync(path.join(dir, 'f.txt'), 'a\nB\nc\nd\n');
      g('commit', '-qam', 'pr');
      const prHead = g('rev-parse', 'HEAD');
      // The target moves on; its own change isn't the PR's.
      g('checkout', '-q', target0);
      writeFileSync(path.join(dir, 'g.txt'), 'x\ny\n');
      g('add', '.');
      g('commit', '-qm', 'main');
      const target = g('rev-parse', 'HEAD');
      expect(await localDiffStat(dir, target, prHead)).toEqual({ additions: 2, deletions: 1 });
      expect(await localDiffStat(dir, target, 'f'.repeat(40))).toBeNull();
      expect(await localDiffStat(dir, '', prHead)).toBeNull();
    } finally {
      await removeDir(dir);
    }
  });
});
