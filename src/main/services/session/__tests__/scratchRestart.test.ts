import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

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
    const { claudeProjectDir } = await import('@main/services/claude');
    const transcripts = claudeProjectDir(path.join(root, 'wt'));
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
  sessions.connect({ sessionAccess: () => null, taskListChanged: () => {} });
  return { db, sessions, forgetSessionTask, START_DEADLINE_MS };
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
/** Everything Dash has set aside, by any name. */
const aside = () => {
  const dir = path.join(m.userData, 'scratchpads', taskId);
  return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
};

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

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  close?.();
  close = undefined;
  vi.unstubAllEnvs();
  fs.rmSync(root, { recursive: true, force: true });
});

describe("a session's scratch files over a restart", () => {
  it.each([
    ['a fresh restart', { fresh: true }],
    ['a restart that resumes the conversation', { fresh: false }],
  ])('are in the new session after %s', async (_, opts) => {
    await restart(opts);
    expect(read(scratch('handoff.md'))).toBe('read me');
    expect(read(scratch('notes', 'plan.md'))).toBe('step one');
    expect(aside()).toEqual([]);
  });

  it('are there while Dash still looks the new session up', async () => {
    let seen: string[] = [];
    before.started = (jobId) => {
      before.agents = async () => {
        await vi.waitFor(() => {
          seen = fs.readdirSync(path.join(jobDir(jobId), 'tmp'));
          expect(seen).not.toEqual([]);
        });
      };
    };
    await restart();
    expect(seen.sort()).toEqual(['handoff.md', 'notes']);
  });

  it('never replace a file the new session already wrote', async () => {
    before.started = (jobId) => {
      write(path.join(jobDir(jobId), 'tmp', 'handoff.md'), 'new');
      write(path.join(jobDir(jobId), 'tmp', 'notes', 'todo.md'), 'new');
    };
    await restart();
    expect(read(scratch('handoff.md'))).toBe('new');
    expect(read(scratch('handoff.md.before-restart'))).toBe('read me');
    expect(fs.readdirSync(scratch('notes')).sort()).toEqual(['plan.md', 'todo.md']);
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
    expect(read(scratch('handoff.md'))).toBe('read me');
  });

  it('go into another volume whole, and come back', async () => {
    const rename = fs.promises.rename;
    const volume = (file: unknown) => String(file).startsWith(m.userData);
    vi.spyOn(fs.promises, 'rename').mockImplementation(async (from, to) => {
      if (volume(from) !== volume(to)) throw Object.assign(new Error('EXDEV'), { code: 'EXDEV' });
      return rename(from, to);
    });
    await restart();
    expect(read(scratch('handoff.md'))).toBe('read me');
    expect(read(scratch('notes', 'plan.md'))).toBe('step one');
    expect(aside()).toEqual([]);
  });

  it('stay in the old job, which is then not removed, when they cannot be taken out', async () => {
    const old = scratch('handoff.md');
    fs.mkdirSync(m.userData, { recursive: true });
    fs.writeFileSync(path.join(m.userData, 'scratchpads'), 'in the way');
    await restart();
    expect(read(old)).toBe('read me');
    expect(jobs.size).toBe(2);
  });

  it('go with the task when it is deleted', async () => {
    before['--bg'] = () => Promise.reject(new Error('no'));
    await expect(restart()).rejects.toThrow();
    expect(aside()).toHaveLength(1);
    dash.forgetSessionTask(taskId);
    await vi.waitFor(() => expect(aside()).toEqual([]));
  });
});
