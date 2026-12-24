import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const m = vi.hoisted(() => ({
  userData: '',
  claude: async (_args: string[]): Promise<string> => '',
  notifyDesktop: vi.fn(),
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
vi.mock('@main/utils/appWindow', () => ({
  notifyDesktop: m.notifyDesktop,
  mainWindow: () => null,
  isAppOnScreen: () => true,
}));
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

interface Job {
  id: string;
  sessionId: string;
  cwd: string;
  settings: string;
  pid?: number;
}

/**
 * Claude Code's supervisor, as far as remote control goes (each seen live,
 * 2.1.357): a job that starts reads its `--settings`, connects when
 * `remoteControlAtStartup` is true or its state still names a bridge, and
 * names a new bridge for a new connection. A resumed session's job has the id
 * the job before it had. A stop or a crash leaves the bridge in the state; the
 * person disconnecting takes it out.
 */
class FakeClaude {
  jobs = new Map<string, Job>();
  /** Remote control connects; false: signed out, or offline. */
  connects = true;
  private made = 0;

  constructor(private readonly configDir: string) {}

  private stateFile(jobId: string): string {
    return path.join(this.configDir, 'jobs', jobId, 'state.json');
  }
  bridge(jobId: string): string | undefined {
    return JSON.parse(fs.readFileSync(this.stateFile(jobId), 'utf8')).bridgeSessionId;
  }
  setBridge(jobId: string, bridgeSessionId: string | undefined): void {
    fs.mkdirSync(path.dirname(this.stateFile(jobId)), { recursive: true });
    fs.writeFileSync(this.stateFile(jobId), JSON.stringify({ bridgeSessionId }));
  }
  /** `/rc` in the session, by whoever. */
  connect(jobId: string): void {
    this.setBridge(jobId, `cse_link${++this.made}`);
  }
  private run(job: Job): void {
    job.pid = ++this.made;
    const settings = JSON.parse(fs.readFileSync(job.settings, 'utf8'));
    if (this.connects && settings.remoteControlAtStartup === true && !this.bridge(job.id)) {
      this.connect(job.id);
    }
  }

  cli = async (args: string[]): Promise<string> => {
    const [verb, id = ''] = args;
    const job = this.jobs.get(id);
    switch (verb) {
      case 'agents':
        return JSON.stringify([...this.jobs.values()].map((j) => ({ ...j, status: 'idle' })));
      case 'stop':
        if (job) job.pid = undefined;
        return '';
      case 'rm':
        this.jobs.delete(id);
        fs.rmSync(path.dirname(this.stateFile(id)), { recursive: true, force: true });
        return '';
      case 'respawn':
        this.run(job!);
        return '';
      case '--bg': {
        const value = (flag: string) => args[args.indexOf(flag) + 1]!;
        const jobId = args.includes('--resume')
          ? value('--resume').slice(0, 8)
          : (++this.made).toString(16).padStart(8, '0');
        const next = {
          id: jobId,
          sessionId: `${jobId}-s`,
          cwd: '/wt',
          settings: value('--settings'),
        };
        this.jobs.set(jobId, next);
        this.setBridge(jobId, undefined);
        this.run(next);
        return `backgrounded · ${jobId} · t`;
      }
      default:
        throw new Error(`unexpected claude ${args.join(' ')}`);
    }
  };
}

let root: string;
let claude: FakeClaude;
let dash: Awaited<ReturnType<typeof startDash>>;
let close: (() => void) | undefined;
let taskId: string;

/** Dash started (again) on the same database, with nothing in memory. */
async function startDash() {
  close?.();
  vi.resetModules();
  const { databaseService: db } = await import('@main/db');
  db.initialize({
    hasGit: () => false,
    watches: { syncMemoryWatches: () => {}, syncGitPresenceWatches: () => {} },
  });
  close = () => db.close();
  const { claudeProjectDir } = await import('@main/services/claude');
  const { supervisorService } = await import('../SupervisorService');
  const { taskSessionService: sessions } = await import('../TaskSessionService');
  const { remoteControlService } = await import('../RemoteControlService');
  sessions.connect({ sessionAccess: () => null, taskListChanged: () => {} });
  return {
    db,
    sessions,
    claudeProjectDir,
    list: () => supervisorService.refresh('test'),
    /** The link Dash shows for the task. */
    link: () => remoteControlService.getAllStates()[taskId]?.url,
  };
}

const job = () => claude.jobs.get(dash.db.getTask(taskId)!.jobId!)!;
const linkOf = (bridge: string | undefined) =>
  bridge && `https://claude.ai/code/${bridge.replace('cse_', 'session_')}`;

/** The task's session runs, with a turn behind it, so a restart resumes it. */
async function startTask() {
  await dash.sessions.start(taskId);
  const dir = dash.claudeProjectDir(dash.db.getTask(taskId)!.path);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${job().sessionId}.jsonl`), '');
  await dash.list();
}
async function turnOn() {
  claude.connect(job().id);
  await dash.list();
}
async function turnOff() {
  claude.setBridge(job().id, undefined);
  await dash.list();
}

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-remote-control-'));
  m.userData = path.join(root, 'userData');
  vi.stubEnv('CLAUDE_CONFIG_DIR', path.join(root, 'claude'));
  claude = new FakeClaude(path.join(root, 'claude'));
  m.claude = claude.cli;
  m.notifyDesktop.mockClear();
  dash = await startDash();
  const project = dash.db.saveProject({ name: 'p', path: path.join(root, 'repo') });
  taskId = dash.db.saveTask({
    projectId: project.id,
    name: 'Fix login',
    branch: 'b',
    path: path.join(root, 'wt'),
  }).id;
});

afterEach(async () => {
  await dash.list();
  vi.useRealTimers();
  close?.();
  close = undefined;
  vi.unstubAllEnvs();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('remote control the person turned on', () => {
  beforeEach(async () => {
    await startTask();
    await turnOn();
  });

  it.each([
    ['a fresh restart', { fresh: true }],
    ['a restart that resumes the conversation', { fresh: false }],
  ])('comes back after %s, with no pane open, and Dash shows the new link', async (_, opts) => {
    const before = dash.link();
    await dash.sessions.restartAndStart(taskId, opts);
    await dash.list();
    expect(dash.link()).toBe(linkOf(claude.bridge(job().id)));
    expect(dash.link()).not.toBe(before);
    expect(dash.link()).toBeTruthy();
  });

  it('comes back in the job after one that crashed and is no longer listed', async () => {
    claude.jobs.delete(job().id);
    await dash.list();
    expect(dash.link()).toBeUndefined();
    await dash.sessions.start(taskId);
    await dash.list();
    expect(dash.link()).toBeTruthy();
  });

  it('comes back after a sleep, a Dash restart and a fresh restart in turn', async () => {
    await dash.sessions.stop(taskId, 'manual');
    await dash.list();
    dash = await startDash();
    await dash.list();
    await dash.sessions.restartAndStart(taskId, { fresh: true });
    await dash.list();
    expect(dash.link()).toBeTruthy();
  });

  it('comes back at the next restart when a new job had no link yet as Dash listed it', async () => {
    claude.connects = false;
    await dash.sessions.restartAndStart(taskId, { fresh: true });
    await dash.list();
    expect(dash.link()).toBeUndefined();
    claude.connects = true;
    await dash.sessions.restartAndStart(taskId, { fresh: true });
    await dash.list();
    expect(dash.link()).toBeTruthy();
  });

  it('survives a listing that cannot read the state of its job', async () => {
    fs.writeFileSync(path.join(root, 'claude', 'jobs', job().id, 'state.json'), '{"brid');
    await dash.list();
    expect(dash.link()).toBeTruthy();
    await dash.sessions.restartAndStart(taskId, { fresh: true });
    await dash.list();
    expect(dash.link()).toBeTruthy();
  });

  it.each([
    ['a fresh restart', () => dash.sessions.restartAndStart(taskId, { fresh: true })],
    ['a restart that resumes', () => dash.sessions.restartAndStart(taskId)],
    [
      'a sleep and a wake',
      async () => {
        await dash.sessions.stop(taskId, 'manual');
        await dash.sessions.start(taskId);
      },
    ],
    ["a restart by Claude Code's own supervisor", () => claude.cli(['respawn', job().id])],
  ])('stays off after they turned it off in the session, through %s', async (_, restart) => {
    // In a job that itself started with it on.
    await dash.sessions.restartAndStart(taskId, { fresh: true });
    await startTask();
    expect(dash.link()).toBeTruthy();
    await turnOff();
    await restart();
    await dash.list();
    expect(job().pid).toBeDefined();
    expect(dash.link()).toBeUndefined();
  });

  it.each([
    ['restarts it', () => dash.sessions.restartAndStart(taskId, { fresh: true })],
    [
      'wakes it, asleep since',
      async () => {
        claude.jobs.get(job().id)!.pid = undefined;
        dash = await startDash();
        await dash.sessions.start(taskId);
      },
    ],
  ])('stays off when they turned it off just before Dash %s, unlisted', async (_, start) => {
    claude.setBridge(job().id, undefined);
    await start();
    await dash.list();
    expect(job().pid).toBeDefined();
    expect(dash.link()).toBeUndefined();
  });

  it('stays off when they turned it off while Dash was closed', async () => {
    claude.setBridge(job().id, undefined);
    dash = await startDash();
    await dash.list();
    await dash.sessions.restartAndStart(taskId, { fresh: true });
    await dash.list();
    expect(dash.link()).toBeUndefined();
  });

  it('comes back again once they turned it on after turning it off', async () => {
    await turnOff();
    await turnOn();
    await dash.sessions.restartAndStart(taskId, { fresh: true });
    await dash.list();
    expect(dash.link()).toBeTruthy();
  });

  describe('that does not come back', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    });
    const waitOut = async () => {
      await vi.advanceTimersByTimeAsync(60_000);
      vi.useRealTimers();
      await dash.list();
      await new Promise((r) => setTimeout(r, 20));
    };

    it('is told to the person once', async () => {
      claude.connects = false;
      await dash.sessions.restartAndStart(taskId, { fresh: true });
      await waitOut();
      expect(m.notifyDesktop).toHaveBeenCalledOnce();
      expect(m.notifyDesktop.mock.calls[0]![0].body).toContain('Fix login');
    });

    it('is not told when the link came, unseen by any listing since', async () => {
      claude.connects = false;
      await dash.sessions.restartAndStart(taskId, { fresh: true });
      await dash.list();
      claude.connect(job().id);
      await waitOut();
      expect(m.notifyDesktop).not.toHaveBeenCalled();
    });

    it('is not told of a session put to sleep meanwhile', async () => {
      claude.connects = false;
      await dash.sessions.restartAndStart(taskId, { fresh: true });
      await dash.sessions.stop(taskId, 'manual');
      // Twice: the first can join a listing that began before the stop.
      await dash.list();
      await dash.list();
      await waitOut();
      expect(m.notifyDesktop).not.toHaveBeenCalled();
    });
  });
});

it('comes back when the person turned it on just before the restart, unlisted', async () => {
  await startTask();
  claude.connect(job().id);
  await dash.sessions.restartAndStart(taskId, { fresh: true });
  await dash.list();
  expect(dash.link()).toBeTruthy();
});

describe('a task that never had remote control', () => {
  it('restarts without it, and leaves the choice to Claude Code’s own default', async () => {
    await startTask();
    await dash.sessions.restartAndStart(taskId, { fresh: true });
    await dash.list();
    expect(dash.link()).toBeUndefined();
    expect(JSON.parse(fs.readFileSync(job().settings, 'utf8'))).not.toHaveProperty(
      'remoteControlAtStartup',
    );
  });
});
