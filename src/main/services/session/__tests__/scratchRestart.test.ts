import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { placeAsar } from '@shared/__tests__/helpers/asar';
import { pinPlatform, windowsLacks } from '@shared/__tests__/helpers/platform';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
// The one keptScratch uses, for the spies below.
import * as fs from 'original-fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';

const m = vi.hoisted(() => ({
  userData: '',
  claude: async (_args: string[]): Promise<string> => '',
}));
vi.mock('electron', () => ({
  app: {
    getPath: () => m.userData,
    getLocale: () => 'en-US',
    getVersion: () => '0.0.0',
    on: vi.fn(),
    removeListener: vi.fn(),
  },
  BrowserWindow: { getAllWindows: () => [] },
  powerMonitor: {},
}));
vi.mock('@main/utils/broadcast');
vi.mock('@main/claudeContract/driftReporter', () => ({ reportFindings: vi.fn() }));
vi.mock('@main/utils/cliExec', () => ({
  execCli: async (_file: string, args: string[]) => ({ stdout: await m.claude(args), stderr: '' }),
}));
vi.mock('@main/services/claude/claudeCli', () => ({
  findClaudePath: async () => '/usr/local/bin/claude',
  findLatestSessionId: () => null,
  isClaudeVersionAtLeast: () => true,
  requireSupportedClaude: async () => {},
}));
import '../TaskSessionService';
import '../index';

// How `claude` is started, which on Windows is through cmd.exe. What is done to files goes by the host.
pinPlatform('linux');

let root: string;
let taskId: string;
let dash: Awaited<ReturnType<typeof startDash>>;
let close: (() => void) | undefined;

/**
 * Claude Code's jobs as far as their folders go (live, 2.1.358): `--bg` makes
 * the job's empty `tmp` before it returns, `rm` deletes the job's folder, and a
 * resumed session's job has the id the job before it had.
 */
const jobs = new Map<string, { id: string; sessionId: string }>();
let made = 0;
/** What a test does to one verb, before Claude Code does its own. */
let before: Partial<Record<string, (jobId: string) => unknown>> = {};

const jobDir = (id: string) => path.join(root, 'claude', 'jobs', id);

async function claude(args: string[]): Promise<string> {
  const [verb = '', id = ''] = args;
  if (verb === '--bg') {
    await before['--bg']?.('');
    const sessionId = args.includes('--resume')
      ? args[args.indexOf('--resume') + 1]!
      : `${(++made).toString(16).padStart(8, '0')}-s`;
    const job = { id: sessionId.slice(0, 8), sessionId };
    jobs.set(job.id, job);
    fs.mkdirSync(path.join(jobDir(job.id), 'tmp'), { recursive: true });
    fs.writeFileSync(path.join(jobDir(job.id), 'state.json'), '{}');
    const { DEFAULT_HOME } = await import('@main/services/claude');
    const transcripts = DEFAULT_HOME.projectDir(path.join(root, 'wt'));
    fs.mkdirSync(transcripts, { recursive: true });
    fs.writeFileSync(path.join(transcripts, `${sessionId}.jsonl`), '');
    await before.started?.(job.id);
    return `backgrounded · ${job.id} · t`;
  }
  await before[verb]?.(id);
  if (verb === 'agents') {
    return JSON.stringify(
      [...jobs.values()].map((j) => ({ ...j, cwd: '/wt', status: 'idle', pid: 1 })),
    );
  }
  if (verb === 'rm') {
    jobs.delete(id);
    fs.rmSync(jobDir(id), { recursive: true, force: true });
  }
  return '';
}

/** Dash started (again) on the same data, with nothing in memory. */
async function startDash() {
  close?.();
  vi.resetModules();
  const { databaseService: db } = await import('@main/db');
  db.initialize({
    hasGit: () => false,
    watches: { syncMemoryWatches: () => {}, syncGitPresenceWatches: () => {} },
  });
  close = () => db.close();
  const { taskSessionService: sessions, forgetSessionTask } = await import('../index');
  const { START_DEADLINE_MS } = await import('../TaskSessionService');
  sessions.connect({
    sessionAccess: () => null,
    taskListChanged: () => {},
    conversation: { prepare: async () => {}, env: () => ({}), context: '', run: async () => {} },
  });
  const { telemetryService } = await import('@main/services/telemetry');
  const capture = vi.spyOn(telemetryService, 'capture').mockReturnValue(true);
  /** How each carry-over this run counted ended. */
  const carried = () =>
    capture.mock.calls
      .filter(([event]) => event === 'scratchpad_carried')
      .map(([, properties]) => (properties as { outcome: string }).outcome);
  return { db, sessions, forgetSessionTask, START_DEADLINE_MS, carried };
}

const scratch = (...file: string[]) =>
  path.join(jobDir(dash.db.getTask(taskId)!.jobId!), 'tmp', ...file);
function write(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}
const read = (file: string) => fs.readFileSync(file, 'utf8');
const restart = (opts: { fresh?: boolean } = { fresh: true }) =>
  dash.sessions.restartAndStart(taskId, opts);
/** The task's folder of files Dash has set aside. */
const kept = (...file: string[]) => path.join(m.userData, 'scratchpads', taskId, ...file);
/** Everything Dash has set aside, by any name. */
const aside = () => (fs.existsSync(kept()) ? fs.readdirSync(kept()) : []);
/** A start doesn't wait for the files: once they have all moved, nothing is left aside. */
const delivered = () => vi.waitFor(() => expect(fs.existsSync(kept())).toBe(false));

/** Another volume for Dash's data: no rename between it and the jobs. */
function splitVolumes(): void {
  const rename = fs.promises.rename;
  const volume = (file: unknown) => String(file).startsWith(m.userData);
  vi.spyOn(fs.promises, 'rename').mockImplementation(async (from, to) => {
    if (volume(from) !== volume(to)) throw Object.assign(new Error('EXDEV'), { code: 'EXDEV' });
    return rename(from, to);
  });
}

/** Runs `during` with each copy's target, once its data is there and before it gets its name. */
function onCopy(during: (to: string) => unknown): void {
  const cp = fs.promises.cp;
  vi.spyOn(fs.promises, 'cp').mockImplementation(async (from, to, opts) => {
    await cp(from, to, opts);
    await during(String(to));
  });
}

/** A folder as Go's module cache makes them: nothing in it can be changed. */
function writeReadOnly(...dir: string[]): void {
  write(scratch(...dir, 'go.mod'), 'module x');
  fs.chmodSync(scratch(...dir), 0o555);
}

/**
 * A folder named `data` among the files set aside, as another user's on Linux
 * (a container's, left as root): it can be renamed where it is, but not moved
 * out, changed or deleted. A copy of it is the person's own.
 */
function foreignData({ readable }: { readable: boolean }): void {
  const refused = () => Object.assign(new Error('EACCES'), { code: 'EACCES' });
  const inside = (file: unknown) =>
    String(file).startsWith(m.userData) &&
    /[\\/]data(\.[0-9a-f]{8}\.dash-partial)*([\\/]|$)/.test(String(file));
  const refuse = (
    call: 'rename' | 'chmod' | 'access' | 'rmdir' | 'unlink' | 'cp',
    isRefused: (file: unknown, to: unknown) => boolean,
  ) => {
    const real = fs.promises[call] as (...args: unknown[]) => Promise<void>;
    vi.spyOn(fs.promises, call).mockImplementation(async (...args: unknown[]) => {
      if (inside(args[0]) && isRefused(args[0], args[1])) throw refused();
      return real(...args);
    });
  };
  refuse('rename', (from, to) => path.dirname(String(from)) !== path.dirname(String(to)));
  refuse('chmod', () => true);
  refuse('access', () => true);
  refuse('rmdir', () => true);
  refuse('unlink', () => true);
  refuse('cp', () => !readable);
}

/** So the test's own folder can be deleted. */
function unlock(dir: string): void {
  if (!fs.existsSync(dir)) return;
  fs.chmodSync(dir, 0o755);
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) unlock(path.join(dir, entry.name));
  }
}

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-scratch-restart-'));
  m.userData = path.join(root, 'userData');
  m.claude = claude;
  vi.stubEnv('CLAUDE_CONFIG_DIR', path.join(root, 'claude'));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  jobs.clear();
  before = {};
  dash = await startDash();
  const project = dash.db.saveProject({ name: 'p', path: path.join(root, 'repo') });
  taskId = dash.db.saveTask({
    projectId: project.id,
    name: 'Fix login',
    branch: 'b',
    path: path.join(root, 'wt'),
  }).id;
  await dash.sessions.start(taskId);
  write(scratch('handoff.md'), 'read me');
  write(scratch('notes', 'plan.md'), 'step one');
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  close?.();
  close = undefined;
  vi.unstubAllEnvs();
  unlock(root);
  await removeDir(root);
});

describe("a session's scratch files over a restart", () => {
  it.each([
    ['renamed', () => {}],
    ['copied to another volume', splitVolumes],
  ])('bring a checkout with Electron installed, %s', async (_, disk) => {
    disk();
    const file = ['app', 'node_modules', 'electron', 'dist', 'default_app.asar'];
    fs.mkdirSync(path.dirname(scratch(...file)), { recursive: true });
    placeAsar(scratch(...file));
    const asar = fs.readFileSync(scratch(...file));
    await restart();
    await delivered();
    expect(fs.readFileSync(scratch(...file)).equals(asar)).toBe(true);
  });

  it.each([
    ['a fresh restart', { fresh: true }],
    ['a restart that resumes the conversation', { fresh: false }],
  ])('are in the new session after %s', async (_, opts) => {
    await restart(opts);
    await delivered();
    expect(read(scratch('handoff.md'))).toBe('read me');
    expect(read(scratch('notes', 'plan.md'))).toBe('step one');
  });

  it('are there while Dash still looks the new session up', async () => {
    let seen: string[] = [];
    before.started = (jobId) => {
      before.agents = async () => {
        await vi.waitFor(() => {
          seen = fs.readdirSync(path.join(jobDir(jobId), 'tmp')).sort();
          // They move one at a time.
          expect(seen).toHaveLength(2);
        });
      };
    };
    await restart();
    expect(seen).toEqual(['handoff.md', 'notes']);
  });

  it('never replace a file the new session already wrote', async () => {
    before.started = (jobId) => {
      write(path.join(jobDir(jobId), 'tmp', 'handoff.md'), 'new');
      write(path.join(jobDir(jobId), 'tmp', 'notes', 'todo.md'), 'new');
    };
    await restart();
    await delivered();
    expect(read(scratch('handoff.md'))).toBe('new');
    expect(read(scratch('handoff.md.before-restart'))).toBe('read me');
    expect(fs.readdirSync(scratch('notes')).sort()).toEqual(['plan.md', 'todo.md']);
  });

  it('never replace a file the new session writes while they are copied', async () => {
    splitVolumes();
    onCopy((to) => {
      if (to.includes(path.join('tmp', 'handoff.md'))) {
        write(path.join(path.dirname(to), 'handoff.md'), 'new');
      }
    });
    await restart();
    await delivered();
    expect(read(scratch('handoff.md'))).toBe('new');
    expect(read(scratch('handoff.md.before-restart'))).toBe('read me');
  });

  it.each([
    ['on one volume', () => {}],
    ['on two volumes', splitVolumes],
  ])('move with their read-only folders, %s, leaving nothing behind', async (_, volumes) => {
    volumes();
    writeReadOnly('mod');
    // Not the mode it was given: Windows keeps the read-only part of it alone.
    const { mode } = fs.statSync(scratch('mod'));
    for (let n = 0; n < 2; n++) {
      await restart();
      await delivered();
    }
    expect(read(scratch('mod', 'go.mod'))).toBe('module x');
    expect(fs.statSync(scratch('mod')).mode).toBe(mode);
    expect(fs.readdirSync(scratch()).sort()).toEqual(['handoff.md', 'mod', 'notes']);
  });

  // Whether a link is a junction shows nowhere but here: CI's Windows runner may make symlinks too.
  const isJunction = (link: string) =>
    execFileSync('fsutil', ['reparsepoint', 'query', link], { encoding: 'utf8' })
      .toLowerCase()
      .includes('0xa0000003');

  describe.runIf(process.platform === 'win32')('with junctions in them', () => {
    it.each([
      ['renamed, into a new job', () => {}, { fresh: true }],
      ['copied, into a new job', splitVolumes, { fresh: true }],
      ['copied, into the job of the same conversation', splitVolumes, { fresh: false }],
    ])('keep them as junctions, and a relative symlink as it is, %s', async (_, disk, opts) => {
      disk();
      const outside = path.join(root, 'store');
      write(path.join(outside, 'index.js'), 'outside');
      write(scratch('app', 'store', 'x', 'index.js'), 'inside');
      fs.mkdirSync(scratch('app', 'node_modules'));
      const links = ['app/node_modules/x', 'app/node_modules/out', 'top'];
      fs.symlinkSync(scratch('app', 'store', 'x'), scratch(links[0]!), 'junction');
      fs.symlinkSync(outside, scratch(links[1]!), 'junction');
      // An entry of the scratchpad itself, moved on its own.
      fs.symlinkSync(scratch('app', 'store', 'x'), scratch(links[2]!), 'junction');
      fs.symlinkSync('notes', scratch('plans'), 'dir');

      await restart(opts);
      await delivered();

      const readAll = links.map((link) => read(scratch(link, 'index.js')));
      expect(readAll).toEqual(['inside', 'outside', 'inside']);
      expect(links.map((link) => isJunction(scratch(link)))).toEqual([true, true, true]);
      expect(isJunction(scratch('plans'))).toBe(false);
      expect(fs.readlinkSync(scratch('plans'))).toBe('notes');
    });

    it.each([
      ['the same conversation', { fresh: false }],
      ['a new job', { fresh: true }],
    ])('keep a symlink to a file that moves after it one, copied into %s', async (_, opts) => {
      splitVolumes();
      fs.symlinkSync(scratch('notes', 'plan.md'), scratch('a-link'), 'file');
      await restart(opts);
      await delivered();
      expect(isJunction(scratch('a-link'))).toBe(false);
    });
  });

  describe.skipIf(windowsLacks('symlinks anyone may make'))(
    'with full-path symlinks in them',
    () => {
      it.each([
        ['renamed', () => {}],
        ['copied', splitVolumes],
      ])('lead to the same place in a new job, and others where they led, %s', async (_, disk) => {
        disk();
        const outside = path.join(root, 'store');
        write(scratch('app', 'store', 'x', 'index.js'), 'inside');
        fs.symlinkSync(scratch('app', 'store', 'x'), scratch('app', 'folder'));
        fs.symlinkSync(scratch('handoff.md'), scratch('app', 'file'));
        fs.symlinkSync(scratch('notes', 'plan.md'), scratch('a-link'));
        fs.symlinkSync(scratch('not-yet.md'), scratch('dangling'));
        fs.symlinkSync(outside, scratch('out'));
        fs.symlinkSync('notes', scratch('plans'));
        const old = scratch();

        await restart();
        await delivered();

        expect(scratch()).not.toBe(old);
        expect(read(scratch('app', 'folder', 'index.js'))).toBe('inside');
        expect(read(scratch('app', 'file'))).toBe('read me');
        expect(read(scratch('a-link'))).toBe('step one');
        const written = ['dangling', 'out', 'plans'].map((link) => fs.readlinkSync(scratch(link)));
        expect(written).toEqual([scratch('not-yet.md'), outside, 'notes']);
      });

      it('lead into the job after next when the next one could not take them', async () => {
        write(scratch('app', 'index.js'), '');
        fs.symlinkSync(scratch('notes'), scratch('app', 'x'));
        let full = '';
        before.started = (jobId) => {
          full ||= path.join(jobDir(jobId), 'tmp', 'app');
        };
        for (const call of ['rename', 'cp'] as const) {
          const real = fs.promises[call] as (...args: unknown[]) => Promise<void>;
          vi.spyOn(fs.promises, call).mockImplementation(async (...args: unknown[]) => {
            if (path.basename(String(args[0])) === 'app' && String(args[1]).startsWith(full))
              throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
            return real(...args);
          });
        }
        vi.spyOn(console, 'error').mockImplementation(() => {});
        await restart();
        await vi.waitFor(() => expect(dash.carried()).toEqual(['waited']));
        await restart();
        await delivered();
        expect(scratch('app')).not.toBe(full);
        expect(read(scratch('app', 'x', 'plan.md'))).toBe('step one');
      });

      it('are never gone while they are made again, should Dash quit there', async () => {
        fs.symlinkSync(scratch('notes'), scratch('plans'));
        const rename = fs.promises.rename;
        const quit = new Promise<string>((resolve) => {
          vi.spyOn(fs.promises, 'rename').mockImplementation(async (from, to) => {
            if (String(from).endsWith('.dash-partial') && path.basename(String(to)) === 'plans') {
              resolve(String(to));
              return new Promise(() => {});
            }
            return rename(from, to);
          });
        });
        void restart();
        expect(path.basename(fs.readlinkSync(await quit))).toBe('notes');
      });

      describe('whose target the session has a namesake of', () => {
        /** As the new session starts, before any file is given back. */
        const sessionWrites = (...file: string[]) => {
          before.started = (jobId) => write(path.join(jobDir(jobId), 'tmp', ...file), 'new');
        };

        it.each([
          ['a file', ['handoff.md'], ['handoff.md'], 'read me'],
          ['a file in a folder both have', ['notes', 'plan.md'], ['notes', 'plan.md'], 'step one'],
          ['a file in a folder that got another name', ['notes'], ['notes', 'plan.md'], 'step one'],
        ])('lead to their own, %s', async (_, taken, target, text) => {
          // One entry that moves before `notes` does, and one after.
          fs.mkdirSync(scratch('app'));
          const links = [['app', 'link'], ['z-link']];
          for (const link of links) fs.symlinkSync(scratch(...target), scratch(...link));
          sessionWrites(...taken);
          await restart();
          await delivered();
          expect(read(scratch(...taken))).toBe('new');
          expect(links.map((link) => read(scratch(...link)))).toEqual([text, text]);
        });

        it('lead to their own from inside a folder that itself got another name', async () => {
          write(scratch('app', 'store', 'a.md'), 'mine');
          fs.symlinkSync(scratch('app', 'store'), scratch('app', 'link'));
          sessionWrites('app');
          await restart();
          await delivered();
          expect(read(scratch('app.before-restart', 'link', 'a.md'))).toBe('mine');
        });

        it('lead to their own when the job is the one they came from', async () => {
          fs.symlinkSync(scratch('handoff.md'), scratch('latest'));
          sessionWrites('handoff.md');
          await restart({ fresh: false });
          await delivered();
          expect(read(scratch('handoff.md'))).toBe('new');
          expect(read(scratch('latest'))).toBe('read me');
        });

        it('never replace a file the session puts where one is', async () => {
          // Each leads to the other: the first to move is aimed again, in the job, as the second has.
          const names = ['one', 'two'];
          for (const [i, name] of names.entries()) {
            fs.mkdirSync(scratch(name));
            fs.symlinkSync(scratch(names[1 - i]!), scratch(name, 'link'));
          }
          let inJob = '';
          before.started = (jobId) => {
            inJob = path.join(jobDir(jobId), 'tmp');
            for (const name of names) write(path.join(inJob, name), 'new');
          };
          const symlink = fs.promises.symlink;
          let link = '';
          vi.spyOn(fs.promises, 'symlink').mockImplementation(async (target, at, type) => {
            await symlink(target, at, type);
            if (link || !inJob || !String(at).startsWith(inJob)) return;
            link = path.join(path.dirname(String(at)), 'link');
            fs.unlinkSync(link);
            write(link, 'the session wrote this');
          });
          const printed = vi.spyOn(console, 'error');
          await restart();
          await delivered();
          expect(read(link)).toBe('the session wrote this');
          expect(fs.readdirSync(path.dirname(link))).toEqual(['link']);
          expect(printed.mock.calls).toEqual([]);
        });

        it('open nothing while their own cannot be moved', async () => {
          fs.symlinkSync(scratch('handoff.md'), scratch('latest'));
          sessionWrites('handoff.md');
          for (const call of ['rename', 'cp'] as const) {
            const real = fs.promises[call] as (...args: unknown[]) => Promise<void>;
            vi.spyOn(fs.promises, call).mockImplementation(async (...args: unknown[]) => {
              if (path.basename(String(args[0])) === 'handoff.md') throw new Error('stuck');
              return real(...args);
            });
          }
          vi.spyOn(console, 'error').mockImplementation(() => {});
          await restart();
          await vi.waitFor(() => expect(dash.carried()).toEqual(['waited']));
          expect(fs.lstatSync(scratch('latest')).isSymbolicLink()).toBe(true);
          expect(fs.existsSync(scratch('latest'))).toBe(false);
        });

        it('open nothing when it cannot be told, as their own moved before Dash quit', async () => {
          write(scratch('handoff.md.before-restart'), 'mine');
          fs.mkdirSync(kept('1-aaaaaaaa'), { recursive: true });
          const old = path.join(jobDir('aaaaaaaa'), 'tmp', 'handoff.md');
          fs.symlinkSync(old, kept('1-aaaaaaaa', 'latest'));
          await dash.sessions.start(taskId);
          await delivered();
          expect(fs.readlinkSync(scratch('latest'))).toBe(old);
        });

        it.each(['a-link', 'z-link'])(
          'nor in a folder both have, moved before it or after: %s',
          async (link) => {
            write(scratch('notes', 'plan.md'), 'new');
            write(scratch('notes', 'plan.md.before-restart'), 'mine');
            write(kept('1-aaaaaaaa', 'notes', 'rest.md'), 'mine');
            const old = path.join(jobDir('aaaaaaaa'), 'tmp', 'notes', 'plan.md');
            fs.symlinkSync(old, kept('1-aaaaaaaa', link));
            await dash.sessions.start(taskId);
            await delivered();
            expect(fs.readlinkSync(scratch(link))).toBe(old);
          },
        );
      });

      it.each([
        ['with `..` in it', ['', 'app', '..', 'notes']],
        ['with a doubled separator', ['', '', 'notes']],
      ])('know a path %s, and carry it over as written', async (_, names) => {
        const rest = names.join('/');
        fs.mkdirSync(scratch('app'));
        fs.symlinkSync(scratch() + rest, scratch('link'));
        await restart();
        await delivered();
        expect(fs.readlinkSync(scratch('link'))).toBe(scratch() + rest);
        expect(read(scratch('link', 'plan.md'))).toBe('step one');
      });

      it('stay as they are where `..` climbs out of the scratchpad', async () => {
        const out = `${scratch()}/notes/../../state.json`;
        fs.symlinkSync(out, scratch('link'));
        await restart();
        await delivered();
        expect(fs.readlinkSync(scratch('link'))).toBe(out);
      });

      it('know the scratchpad by another path to it, and not a folder that only ends alike', async () => {
        const alias = path.join(root, 'alias');
        fs.symlinkSync(path.join(root, 'claude'), alias);
        const inClaude = path.relative(path.join(root, 'claude'), scratch('notes'));
        const alike = path.join(root, 'backup', path.relative(jobDir('..'), scratch('notes')));
        write(path.join(alike, 'plan.md'), 'a backup');
        fs.symlinkSync(path.join(alias, inClaude), scratch('plans'));
        fs.symlinkSync(alike, scratch('backup'));
        await restart();
        await delivered();
        expect(read(scratch('plans', 'plan.md'))).toBe('step one');
        expect(fs.readlinkSync(scratch('backup'))).toBe(alike);
      });
    },
  );

  describe('with links in them', () => {
    it('keep the old link where a new one is refused, and nothing half made', async () => {
      const target = scratch('notes');
      fs.mkdirSync(scratch('app'));
      fs.symlinkSync(target, scratch('app', 'x'), 'junction');
      vi.spyOn(fs.promises, 'symlink').mockRejectedValue(new Error('refused'));
      await restart();
      await delivered();
      expect(fs.readdirSync(scratch('app'))).toEqual(['x']);
      expect(path.relative(target, fs.readlinkSync(scratch('app', 'x')))).toBe('');
    });

    it('put a link in place where its rename is refused', async () => {
      fs.symlinkSync(scratch('notes'), scratch('plans'), 'junction');
      const rename = fs.promises.rename;
      vi.spyOn(fs.promises, 'rename').mockImplementation(async (from, to) => {
        if (String(from).endsWith('.dash-partial') && path.basename(String(to)) === 'plans') {
          throw new Error('refused');
        }
        return rename(from, to);
      });
      await restart();
      await delivered();
      expect(read(scratch('plans', 'plan.md'))).toBe('step one');
      expect(fs.readdirSync(scratch()).sort()).toEqual(['handoff.md', 'notes', 'plans']);
    });

    it('join a folder the session made while they were looked through', async () => {
      write(scratch('app', 'index.js'), '');
      let inJob = '';
      before.started = (jobId) => {
        inJob = path.join(jobDir(jobId), 'tmp');
      };
      const readdir = fs.promises.readdir as (...args: unknown[]) => Promise<unknown>;
      vi.spyOn(fs.promises, 'readdir').mockImplementation((async (...args: unknown[]) => {
        const from = String(args[0]);
        if (from.startsWith(m.userData) && path.basename(from) === 'app') {
          write(path.join(inJob, 'app', 'new.md'), '');
        }
        return readdir(...args);
      }) as never);
      await restart();
      await delivered();
      expect(fs.readdirSync(scratch()).sort()).toEqual(['app', 'handoff.md', 'notes']);
      expect(fs.readdirSync(scratch('app')).sort()).toEqual(['index.js', 'new.md']);
    });

    it('drop a link Dash quit before it put in place', async () => {
      write(kept('1-aaaaaaaa', 'app', 'a.md'), '');
      const half = kept('1-aaaaaaaa', 'app', 'x.0123abcd.dash-partial');
      fs.symlinkSync(root, half, 'junction');
      await dash.sessions.start(taskId);
      await delivered();
      expect(fs.readdirSync(scratch('app'))).toEqual(['a.md']);
    });
  });

  it('are there, the files, before a folder beside them is looked through or moved', async () => {
    write(scratch('app', 'index.js'), '');
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    for (const call of ['readdir', 'rename'] as const) {
      const real = fs.promises[call] as (from: unknown, ...rest: unknown[]) => Promise<unknown>;
      vi.spyOn(fs.promises, call).mockImplementation((async (from: unknown, ...rest: unknown[]) => {
        const isKeptApp =
          String(from).startsWith(m.userData) && path.basename(String(from)) === 'app';
        if (isKeptApp) await released;
        return real(from, ...rest);
      }) as never);
    }
    await restart();
    await vi.waitFor(() => expect(read(scratch('handoff.md'))).toBe('read me'));
    expect(fs.existsSync(scratch('app'))).toBe(false);
    release();
    await delivered();
    expect(fs.existsSync(scratch('app', 'index.js'))).toBe(true);
  });

  it('hold up no start, and a restart meanwhile waits for them', async () => {
    splitVolumes();
    let release!: () => void;
    const copied = new Promise<void>((resolve) => (release = resolve));
    onCopy((to) => (to.startsWith(m.userData) ? undefined : copied));
    await restart();
    expect(aside()).toHaveLength(1);
    const { jobId } = dash.db.getTask(taskId)!;
    const stopped = new Promise<void>((resolve) => (before.stop = () => resolve()));
    const again = restart();
    await stopped;
    // Long enough for a restart that doesn't wait to be done.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect([...jobs.keys()]).toEqual([jobId]);
    release();
    await again;
    await delivered();
    expect(read(scratch('handoff.md'))).toBe('read me');
    expect(fs.readdirSync(scratch()).sort()).toEqual(['handoff.md', 'notes']);
  });

  it('are not taken from the session by a restart that gave up waiting for them', async () => {
    splitVolumes();
    let release!: () => void;
    const copied = new Promise<void>((resolve) => (release = resolve));
    let setAside = 0;
    onCopy((to) => {
      if (!to.startsWith(m.userData)) return copied;
      setAside++;
      return undefined;
    });
    await restart();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const stopped = new Promise<void>((resolve) => (before.stop = () => resolve()));
    const late = expect(restart()).rejects.toThrow(/took longer/);
    await stopped;
    // So it is in line behind the copy.
    await new Promise((resolve) => setImmediate(resolve));
    await vi.advanceTimersByTimeAsync(3 * dash.START_DEADLINE_MS);
    await late;
    vi.useRealTimers();
    // Moved by the give-back in line behind the restart's turn.
    write(kept('1-aaaaaaaa', 'last.md'), 'last');
    await dash.sessions.start(taskId);
    release();
    await vi.waitFor(() => expect(read(scratch('last.md'))).toBe('last'));
    expect(setAside).toBe(1);
    expect(read(scratch('handoff.md'))).toBe('read me');
  });

  it('are counted once as kept, and as lost when nothing is left to give back', async () => {
    await restart();
    await delivered();
    await vi.waitFor(() => expect(dash.carried()).toEqual(['kept']));
    before['--bg'] = () => fs.rmSync(kept(), { recursive: true });
    await restart();
    await vi.waitFor(() => expect(dash.carried()).toEqual(['kept', 'lost']));
    before = {};
    await dash.sessions.start(taskId);
    expect(dash.carried()).toEqual(['kept', 'lost']);
  });

  it('an empty folder sets nothing aside', async () => {
    fs.rmSync(scratch('handoff.md'));
    fs.rmSync(scratch('notes'), { recursive: true });
    before['--bg'] = () => expect(aside()).toEqual([]);
    await restart();
    expect(fs.readdirSync(scratch())).toEqual([]);
  });
});

describe('scratch files when a restart is cut short', () => {
  it('wait for the next start after one that failed, over a restart of Dash', async () => {
    before['--bg'] = () => Promise.reject(new Error('no'));
    await expect(restart()).rejects.toThrow();
    before = {};
    dash = await startDash();
    await dash.sessions.start(taskId);
    await delivered();
    expect(read(scratch('handoff.md'))).toBe('read me');
  });

  it('are back in the old job when Dash quit before removing it', async () => {
    const { jobId } = dash.db.getTask(taskId)!;
    const removing = new Promise<void>((resolve) => {
      before.rm = () => {
        resolve();
        return new Promise(() => {});
      };
    });
    void restart();
    await removing;
    before = {};
    dash = await startDash();
    await dash.sessions.start(taskId);
    await delivered();
    expect(dash.db.getTask(taskId)!.jobId).toBe(jobId);
    expect(read(scratch('handoff.md'))).toBe('read me');
  });

  it('are set aside again from a job that landed past its deadline', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let land!: () => void;
    const started = new Promise<void>((resolve) => {
      before.started = () => {
        resolve();
        return new Promise<void>((r) => (land = r));
      };
    });
    const late = expect(restart()).rejects.toThrow(/took longer/);
    await started;
    await vi.advanceTimersByTimeAsync(3 * dash.START_DEADLINE_MS);
    await late;
    vi.useRealTimers();
    before = {};
    land();
    await vi.waitFor(() => expect(jobs.size).toBe(0));
    await dash.sessions.start(taskId);
    await delivered();
    expect(read(scratch('handoff.md'))).toBe('read me');
  });

  /**
   * With files set aside, a start that runs past its deadline: its job lands
   * just before that, and stays the task's, or just after, and is undone: its
   * `claude stop` waits for `letStop`.
   */
  async function startPastDeadline(
    lands: 'before' | 'after',
  ): Promise<{ jobId: string; letStop: () => void }> {
    before['--bg'] = () => Promise.reject(new Error('no'));
    await expect(restart()).rejects.toThrow();
    let land!: () => void;
    let letStop!: () => void;
    const landed = new Promise<void>((resolve) => (land = resolve));
    const stopped = new Promise<void>((resolve) => (letStop = resolve));
    let late = '';
    let stopping = false;
    const stop = (jobId: string) => {
      if (jobId !== late) return undefined;
      stopping = true;
      return stopped;
    };
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const until = async (done: () => boolean) => {
      while (!done()) await new Promise((resolve) => setImmediate(resolve));
    };
    before = {
      stop,
      started: (jobId) => {
        late = jobId;
        return landed;
      },
      // Its session is still being looked up when the deadline comes.
      agents: () => new Promise(() => {}),
    };
    const start = expect(dash.sessions.start(taskId)).rejects.toThrow(/took longer/);
    await until(() => late !== '');
    await vi.advanceTimersByTimeAsync(dash.START_DEADLINE_MS - 1000);
    if (lands === 'before') {
      land();
      await until(() => fs.existsSync(path.join(jobDir(late), 'tmp', 'handoff.md')));
    }
    await vi.advanceTimersByTimeAsync(1000);
    await start;
    land();
    if (lands === 'after') await until(() => stopping);
    vi.useRealTimers();
    before = { stop };
    return { jobId: late, letStop };
  }

  it('stay in a job that landed just before the deadline, which the next start finds', async () => {
    const { jobId } = await startPastDeadline('before');
    expect(await dash.sessions.start(taskId)).toMatchObject({ jobId });
    await vi.waitFor(() => expect(read(scratch('handoff.md'))).toBe('read me'));
  });

  it('are not given to a job that landed past the deadline', async () => {
    const { letStop } = await startPastDeadline('after');
    await dash.sessions.start(taskId);
    await vi.waitFor(() => expect(read(scratch('handoff.md'))).toBe('read me'));
    letStop();
  });

  it('go into another volume whole, and come back', async () => {
    splitVolumes();
    await restart();
    await delivered();
    expect(read(scratch('handoff.md'))).toBe('read me');
    expect(read(scratch('notes', 'plan.md'))).toBe('step one');
  });

  it.each([
    ['taken out of the old job', (to: string) => to.startsWith(m.userData)],
    ['given to the new one', (to: string) => to.includes(path.join('tmp', 'notes'))],
  ])('are whole after Dash quit while they were %s', async (_, cutShort) => {
    splitVolumes();
    const quit = new Promise<void>((resolve) => {
      onCopy((to) => {
        if (!cutShort(to)) return undefined;
        resolve();
        return new Promise(() => {});
      });
    });
    void restart();
    await quit;
    // In between, a copy without its name; what it was made from is whole.
    await vi.waitFor(() => expect(dash.db.getTask(taskId)!.jobId).not.toBeNull());
    vi.restoreAllMocks();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    dash = await startDash();
    await dash.sessions.start(taskId);
    await delivered();
    expect(fs.readdirSync(scratch()).sort()).toEqual(['handoff.md', 'notes']);
    expect(read(scratch('handoff.md'))).toBe('read me');
    expect(read(scratch('notes', 'plan.md'))).toBe('step one');
  });

  it('reach the next job though others set aside cannot be moved', async () => {
    write(kept('1-aaaaaaaa', 'older.md'), 'older');
    write(kept('2-bbbbbbbb', 'stuck.md'), 'stuck');
    for (const call of ['rename', 'cp'] as const) {
      const real = fs.promises[call] as (from: unknown, ...rest: unknown[]) => Promise<void>;
      vi.spyOn(fs.promises, call).mockImplementation(async (from: unknown, ...rest: unknown[]) => {
        if (String(from).endsWith('stuck.md')) throw new Error('stuck');
        return real(from, ...rest);
      });
    }
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await dash.sessions.start(taskId);
    await vi.waitFor(() => expect(read(scratch('older.md'))).toBe('older'));
    await vi.waitFor(() => expect(aside()).toEqual(['2-bbbbbbbb']));
    // The folder that still holds a file refuses to go, which is no fault of its own.
    const faults = error.mock.calls.map(([line]) => String(line));
    expect(faults).toContainEqual(expect.stringContaining('[keptScratch.moveEntry]'));
    expect(faults).not.toContainEqual(expect.stringContaining('[keptScratch.removeEmpty]'));
    await vi.waitFor(() => expect(dash.carried()).toEqual(['waited']));
  });

  it("reach the next job though another user's unreadable folder among them cannot", async () => {
    write(scratch('aa.md'), 'before it');
    write(scratch('data', 'db'), 'x');
    write(scratch('zz.md'), 'after it');
    foreignData({ readable: false });
    await restart();
    await vi.waitFor(() => expect(read(scratch('zz.md'))).toBe('after it'));
    expect(read(scratch('aa.md'))).toBe('before it');
    const [name] = aside();
    // The folders beside it move after the files.
    await vi.waitFor(() => expect(fs.readdirSync(kept(name!))).toEqual(['data']));
  });

  it("bring another user's folder once, though it cannot be deleted", async () => {
    write(scratch('data', 'result.json'), 'newer');
    write(kept('1-aaaaaaaa', 'data', 'result.json'), 'older');
    foreignData({ readable: true });
    await restart();
    for (let n = 0; n < 3; n++) {
      // The last to arrive: whatever is given back is there with it.
      write(kept('0-aaaaaaaa', `${n}.md`), '');
      await dash.sessions.start(taskId);
      await vi.waitFor(() => expect(fs.existsSync(scratch(`${n}.md`))).toBe(true));
    }
    expect(fs.readdirSync(scratch('data'))).toEqual(['result.json']);
    expect(
      fs
        .readdirSync(scratch())
        .filter((name) => name.startsWith('data'))
        .sort(),
    ).toEqual(['data', 'data.before-restart']);
    expect(read(scratch('data', 'result.json'))).toBe('newer');
    expect(read(scratch('data.before-restart', 'result.json'))).toBe('older');
    // What can't be deleted is left as it was the first time.
    for (const name of aside()) {
      expect(fs.readdirSync(kept(name))).toEqual([
        expect.stringMatching(/^data\.[0-9a-f]{8}\.dash-partial$/),
      ]);
    }
  });

  it('are all out of the old job before a start wakes it, after a restart that ran out of time', async () => {
    splitVolumes();
    let release!: () => void;
    const copied = new Promise<void>((resolve) => (release = resolve));
    const copying = new Promise<void>((resolve) => {
      onCopy((to) => {
        if (!to.startsWith(m.userData)) return undefined;
        resolve();
        return copied;
      });
    });
    const { jobId } = dash.db.getTask(taskId)!;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const late = expect(restart()).rejects.toThrow(/took longer/);
    await copying;
    await vi.advanceTimersByTimeAsync(3 * dash.START_DEADLINE_MS);
    await late;
    // A start waits no longer than its own deadline.
    const gaveUp = expect(dash.sessions.start(taskId)).rejects.toThrow(/took longer/);
    await vi.advanceTimersByTimeAsync(dash.START_DEADLINE_MS);
    await gaveUp;
    vi.useRealTimers();

    let removed = false;
    before.rm = () => (removed = true);
    let awake = false;
    const start = dash.sessions.start(taskId).then(() => {
      awake = true;
      write(scratch('meanwhile.md'), 'new');
    });
    // Long enough for a start that doesn't wait to be done.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(awake).toBe(false);
    release();
    await start;
    await delivered();
    expect(removed).toBe(false);
    expect(dash.db.getTask(taskId)!.jobId).toBe(jobId);
    expect(fs.readdirSync(scratch()).sort()).toEqual(['handoff.md', 'meanwhile.md', 'notes']);
  });

  it.each([
    ['a restart', () => restart({ fresh: true })],
    [
      'a start that replaces the job',
      () => {
        // Started on no settings file of Dash's.
        write(
          path.join(jobDir(dash.db.getTask(taskId)!.jobId!), 'state.json'),
          '{"respawnFlags":[]}',
        );
        return dash.sessions.start(taskId);
      },
    ],
  ])('stop %s when they cannot be taken out, and the job stays', async (_, again) => {
    // Where os.homedir() looks, on each platform.
    vi.stubEnv('HOME', root);
    vi.stubEnv('USERPROFILE', root);
    const { jobId, sessionId } = dash.db.getTask(taskId)!;
    const inTheWay = path.join(m.userData, 'scratchpads');
    fs.writeFileSync(inTheWay, '');
    const err: Error = await again().then(
      () => new Error('it went on'),
      (e) => e,
    );
    // The reason first, then the folder: a toast cuts it after three lines.
    expect(err.message).toMatch(
      /^(Not a directory|File already exists) while setting aside the scratchpad ~\S+tmp$/,
    );
    expect(err.message).toContain(jobId);
    expect(dash.db.getTask(taskId)).toMatchObject({ jobId, sessionId });
    expect([...jobs.keys()]).toEqual([jobId]);

    fs.rmSync(inTheWay);
    await restart({ fresh: false });
    await delivered();
    expect(dash.db.getTask(taskId)!.sessionId).toBe(sessionId);
    expect(read(scratch('handoff.md'))).toBe('read me');
  });

  it.each([
    ['the app', () => dash.sessions.restart(taskId)],
    ['dashctl, or an agent restarting itself', () => restart({ fresh: false })],
  ])(
    'are why a restart asked for by %s is refused, which the person is told once',
    async (_, ask) => {
      fs.writeFileSync(path.join(m.userData, 'scratchpads'), '');
      const { broadcast } = await import('@main/utils/broadcast');
      vi.mocked(broadcast).mockClear();
      const err: Error = await ask().then(
        () => new Error('it went on'),
        (e) => e,
      );
      const toasts = vi.mocked(broadcast).mock.calls.filter(([channel]) => channel === 'app:toast');
      expect(toasts).toEqual([
        [
          'app:toast',
          expect.objectContaining({
            kind: 'error',
            title: expect.stringContaining(dash.db.getTask(taskId)!.name),
            description: err.message,
          }),
        ],
      ]);
    },
  );

  it('leave no activity of a session whose restart retired its job and failed to start another', async () => {
    const { activityMonitor } = await import('../ActivityMonitor');
    const { supervisorService } = await import('../SupervisorService');
    // Slower than the removal: the listing after the stop finds a task without a job.
    let stopped = false;
    before.stop = async () => void (stopped = true);
    before.agents = async () => {
      if (stopped) await vi.waitFor(() => expect(jobs.size).toBe(0));
    };
    before['--bg'] = () => Promise.reject(new Error('unknown option'));
    expect(activityMonitor.has(taskId)).toBe(true);
    await expect(restart({ fresh: true })).rejects.toThrow();
    await supervisorService.refresh('test');
    expect(dash.db.getTask(taskId)!.jobId).toBeNull();
    expect(activityMonitor.has(taskId)).toBe(false);
  });

  it('go with the task though folders vanish while the rest is made deletable', async () => {
    before['--bg'] = () => Promise.reject(new Error('no'));
    await expect(restart()).rejects.toThrow();
    const [name] = aside();
    const refused = Object.assign(new Error('EACCES'), { code: 'EACCES' });
    vi.spyOn(fs.promises, 'rmdir').mockRejectedValueOnce(refused);
    const { readdir } = fs.promises;
    vi.spyOn(fs.promises, 'readdir').mockImplementation((async (
      ...args: Parameters<typeof readdir>
    ) => {
      const entries = await readdir(...args);
      if (args[0] === kept(name!)) fs.rmSync(kept(name!, 'notes'), { recursive: true });
      return entries;
    }) as typeof readdir);
    dash.forgetSessionTask(taskId);
    await vi.waitFor(() => expect(aside()).toEqual([]));
  });

  it('go with the task when it is deleted, read-only folders and an .asar too', async () => {
    writeReadOnly('mod');
    placeAsar(scratch('app.asar'));
    before['--bg'] = () => Promise.reject(new Error('no'));
    await expect(restart()).rejects.toThrow();
    expect(aside()).toHaveLength(1);
    dash.forgetSessionTask(taskId);
    await vi.waitFor(() => expect(aside()).toEqual([]));
  });
});
