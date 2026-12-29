import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
import { pinPlatform } from '@shared/__tests__/helpers/platform';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const m = vi.hoisted(() => ({
  userData: '',
  claude: async (_args: string[]): Promise<string> => '',
  focused: true,
  notifyDesktop: vi.fn(),
  broadcast: vi.fn(),
  reportFindings: vi.fn(),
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
  isAppFocused: () => m.focused,
  mainWindow: () => null,
  isAppOnScreen: () => true,
}));
vi.mock('@main/utils/broadcast', () => ({ broadcast: m.broadcast, sendTo: vi.fn() }));
vi.mock('@main/claudeContract/driftReporter', () => ({ reportFindings: m.reportFindings }));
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

pinPlatform('linux');

interface Job {
  id: string;
  sessionId: string;
  settings: string;
  pid?: number;
}

const COMMAND = '<command-name>/remote-control</command-name>';
const COULD_NOT_RECONNECT =
  "Remote Control disconnected — Couldn't reconnect to your Remote Control session. Retry, or start a fresh session without --resume. — run /remote-control to reconnect";
const ENDED_ELSEWHERE =
  'Remote Control disconnected — this session was ended or archived from another device or app (code 4090) — run /remote-control to reconnect';
const POLICY = "Remote Control was turned off by your organization's policy.";

/**
 * Claude Code's supervisor, as far as remote control goes (each seen live or in
 * a session's transcript, 2.1.330 to 2.1.357). A process that starts connects
 * when its settings say so or its state still names a bridge, and says in the
 * transcript, later, that it did, or why not. A stop, a crash and a failed reconnect
 * leave the bridge in the state; the person disconnecting, and a policy, take
 * it out. A resumed session's job has the id the job before it had.
 */
class FakeClaude {
  jobs = new Map<string, Job>();
  /** What becomes of a connection at a start: `silent` is one that never says. */
  connects: 'yes' | 'fails' | 'silent' = 'yes';
  /** Whether a starting process gets to its prompt, and with it to a transcript. One woken
   *  in a session that has a transcript never does: Claude Code begins it without its prompt. */
  isPrompt = true;
  /** The arguments of every dispatch. */
  dispatched: string[][] = [];
  private made = 0;
  /** What the starting processes have yet to write of their connection. */
  private unsaid: (() => void)[] = [];

  constructor(
    private readonly configDir: string,
    private readonly projectDir: () => string,
  ) {}

  private write(file: string, value: unknown): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value));
  }
  private stateFile = (jobId: string) => path.join(this.configDir, 'jobs', jobId, 'state.json');
  bridge(jobId: string): string | undefined {
    return JSON.parse(fs.readFileSync(this.stateFile(jobId), 'utf8')).bridgeSessionId;
  }
  setBridge(jobId: string, bridgeSessionId: string | undefined): void {
    const state = JSON.parse(fs.readFileSync(this.stateFile(jobId), 'utf8'));
    this.write(this.stateFile(jobId), { ...state, bridgeSessionId });
  }
  say(job: Job, subtype: string, content: string): void {
    vi.setSystemTime(Date.now() + 1000);
    const line = { type: 'system', subtype, content, timestamp: new Date().toISOString() };
    fs.mkdirSync(this.projectDir(), { recursive: true });
    fs.appendFileSync(
      path.join(this.projectDir(), `${job.sessionId}.jsonl`),
      JSON.stringify(line) + '\n',
    );
  }
  private nowActive(job: Job): void {
    const link = this.bridge(job.id)!.replace('cse_', 'https://claude.ai/code/session_');
    this.say(job, 'bridge_status', `/remote-control is active · Continue here or at ${link}`);
  }
  /** `/remote-control`, typed by the person. */
  connect(job: Job): void {
    this.setBridge(job.id, `cse_link${++this.made}`);
    this.say(job, 'local_command', COMMAND);
    this.nowActive(job);
  }
  /** Disconnected by the person in the panel. */
  disconnect(job: Job): void {
    this.setBridge(job.id, undefined);
    this.say(job, 'local_command', COMMAND);
    const out = '<local-command-stdout>Remote Control disconnected.</local-command-stdout>';
    this.say(job, 'local_command', out);
  }
  /** Ended by the person on their phone: the state goes on naming it. */
  endElsewhere(job: Job): void {
    this.say(job, 'informational', ENDED_ELSEWHERE);
  }
  /** `/clear`: the same process goes on in a new transcript. */
  clear(job: Job): void {
    job.sessionId = `${(++this.made).toString(16).padStart(8, '0')}-c`;
    const file = path.join(this.configDir, 'sessions', `${job.id}.json`);
    this.write(file, { ...JSON.parse(fs.readFileSync(file, 'utf8')), sessionId: job.sessionId });
    this.say(job, 'informational', 'Session cleared');
  }
  /** The starting processes write what became of their connection. */
  finishConnecting(): void {
    for (const write of this.unsaid.splice(0)) write();
  }
  turnOffByPolicy(job: Job): void {
    this.setBridge(job.id, undefined);
    this.say(job, 'informational', POLICY);
  }

  private get userDefault(): unknown {
    const file = path.join(this.configDir, 'settings.json');
    return fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8')).remoteControlAtStartup;
  }
  setUserDefault(remoteControlAtStartup: boolean): void {
    this.write(path.join(this.configDir, 'settings.json'), { remoteControlAtStartup });
  }

  /** Where a session's transcript is. */
  transcript = (job: Job) => path.join(this.projectDir(), `${job.sessionId}.jsonl`);
  /** Appended to the transcript as a message of `kind`'s. */
  message(job: Job, kind: 'human' | 'task-notification', content: string): void {
    vi.setSystemTime(Date.now() + 1000);
    const timestamp = new Date().toISOString();
    const line = { type: 'user', uuid: 'u', origin: { kind }, message: { content }, timestamp };
    fs.mkdirSync(this.projectDir(), { recursive: true });
    fs.appendFileSync(this.transcript(job), JSON.stringify(line) + '\n');
  }
  /** The process comes to its prompt and takes the one it was given. */
  reach(job: Job, isWoken = false): void {
    const { intent } = JSON.parse(fs.readFileSync(this.stateFile(job.id), 'utf8'));
    const isLost = isWoken && fs.existsSync(this.transcript(job));
    this.say(job, 'informational', 'Session started');
    if (intent && !isLost) this.message(job, 'human', intent);
  }

  private run(job: Job, isWoken = false): void {
    vi.setSystemTime(Date.now() + 1000);
    job.pid = ++this.made;
    this.write(path.join(this.configDir, 'sessions', `${job.id}.json`), {
      pid: process.pid,
      jobId: job.id,
      sessionId: job.sessionId,
      startedAt: Date.now(),
      updatedAt: Date.now(),
    });
    if (!this.isPrompt) return;
    this.reach(job, isWoken);
    const settings = JSON.parse(fs.readFileSync(job.settings, 'utf8'));
    const auto = settings.remoteControlAtStartup ?? this.userDefault;
    if ((!auto && !this.bridge(job.id)) || this.connects === 'silent') return;
    const fails = this.connects === 'fails';
    if (!fails && !this.bridge(job.id)) this.setBridge(job.id, `cse_link${++this.made}`);
    const { pid } = job;
    this.unsaid.push(() => {
      if (job.pid !== pid || this.jobs.get(job.id) !== job) return;
      if (fails) this.say(job, 'informational', COULD_NOT_RECONNECT);
      else this.nowActive(job);
    });
  }
  end(job: Job): void {
    job.pid = undefined;
    fs.rmSync(path.join(this.configDir, 'sessions', `${job.id}.json`), { force: true });
  }

  cli = async (args: string[]): Promise<string> => {
    const [verb, id = ''] = args;
    const job = this.jobs.get(id);
    switch (verb) {
      case 'agents':
        return JSON.stringify(
          [...this.jobs.values()].map((j) => ({ ...j, cwd: '/wt', status: 'idle' })),
        );
      case 'stop':
        if (job) this.end(job);
        return '';
      case 'rm':
        this.jobs.delete(id);
        fs.rmSync(path.dirname(this.stateFile(id)), { recursive: true, force: true });
        return '';
      case 'respawn':
        this.run(job!, true);
        return '';
      case '--bg': {
        const value = (flag: string) => args[args.indexOf(flag) + 1]!;
        const sessionId = args.includes('--resume')
          ? value('--resume')
          : `${(++this.made).toString(16).padStart(8, '0')}-s`;
        const next = { id: sessionId.slice(0, 8), sessionId, settings: value('--settings') };
        this.jobs.set(next.id, next);
        vi.setSystemTime(Date.now() + 1000);
        this.dispatched.push(args);
        this.write(this.stateFile(next.id), {
          createdAt: new Date().toISOString(),
          respawnFlags: args.slice(1, args.includes('--') ? args.indexOf('--') : undefined),
          sessionId,
          intent: args.includes('--') ? args.at(-1) : '',
        });
        this.run(next);
        return `backgrounded · ${next.id} · t`;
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
  const { hookServer } = await import('@main/services/claude');
  hookServer.setDesktopNotification({ enabled: true });
  const { supervisorService } = await import('../SupervisorService');
  const { taskSessionService: sessions } = await import('../TaskSessionService');
  const { remoteControlService } = await import('../RemoteControlService');
  const taskListChanged = vi.fn();
  sessions.connect({
    sessionAccess: () => null,
    taskListChanged,
    conversation: { prepare: async () => {}, env: () => ({}), context: '', run: async () => {} },
  });
  const { telemetryService } = await import('@main/services/telemetry');
  const capture = vi.spyOn(telemetryService, 'capture').mockReturnValue(true);
  return {
    db,
    sessions,
    taskListChanged,
    hookServer,
    /** A listing as the processes just started find their connection made or failed. */
    list: () => {
      claude.finishConnecting();
      return supervisorService.refresh('test');
    },
    /** A listing that lands before they wrote what became of it. */
    listEarly: () => supervisorService.refresh('test'),
    /** What each start with it on was counted as. */
    restored: () =>
      capture.mock.calls
        .filter(([event]) => event === 'remote_control_restored')
        .map(([, properties]) => (properties as { outcome: string }).outcome),
    wanted: () => remoteControlService.isWanted(taskId),
    remoteControlService,
    /** What Dash shows for the task: its link, 'not connected' while wanted, or nothing. */
    shown: () => {
      const state = remoteControlService.getAllStates()[taskId];
      return state && (state.url ?? 'not connected');
    },
  };
}

const job = () => claude.jobs.get(dash.db.getTask(taskId)!.jobId!)!;
const link = () => {
  const bridge = claude.bridge(job().id);
  return bridge && `https://claude.ai/code/${bridge.replace('cse_', 'session_')}`;
};
const notices = () =>
  m.broadcast.mock.calls
    .filter(([channel]) => channel === 'pty:remoteControlNotice')
    .map(([, notice]) => `${notice.title}. ${notice.description}`);
/** `ms` later, as a listing then finds it. */
async function later(ms: number) {
  await dash.list();
  vi.setSystemTime(Date.now() + ms);
  await dash.list();
}
const restart = (opts: { fresh?: boolean } = {}) => dash.sessions.restartAndStart(taskId, opts);
const settingOf = () =>
  JSON.parse(fs.readFileSync(job().settings, 'utf8')).remoteControlAtStartup as unknown;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-remote-control-'));
  m.userData = path.join(root, 'userData');
  vi.stubEnv('CLAUDE_CONFIG_DIR', path.join(root, 'claude'));
  const { DEFAULT_HOME } = await import('@main/services/claude');
  claude = new FakeClaude(path.join(root, 'claude'), () =>
    DEFAULT_HOME.projectDir(path.join(root, 'wt')),
  );
  m.claude = claude.cli;
  m.focused = true;
  m.notifyDesktop.mockClear();
  m.broadcast.mockClear();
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
  await removeDir(root);
});

describe('remote control the person turned on', () => {
  beforeEach(async () => {
    await dash.sessions.start(taskId);
    await dash.list();
    claude.connect(job());
    await dash.list();
    expect(dash.shown()).toBe(link());
  });

  it.each([
    ['a fresh restart', { fresh: true }],
    ['a restart that resumes the conversation', { fresh: false }],
  ])('comes back after %s, with no pane open, and Dash shows the new link', async (_, opts) => {
    const before = dash.shown();
    await restart(opts);
    await dash.list();
    expect(link()).toBeDefined();
    expect(dash.shown()).toBe(link());
    expect(dash.shown()).not.toBe(before);
  });

  it('is counted per start by how it came back, a loss once until it is back', async () => {
    expect(dash.restored()).toEqual([]);
    await restart();
    await dash.listEarly();
    expect(dash.restored()).toEqual([]);
    await later(60_000);
    expect(dash.restored()).toEqual(['reconnected']);
    claude.connects = 'fails';
    await restart({ fresh: true });
    await later(60_000);
    expect(dash.restored()).toEqual(['reconnected', 'lost']);
    claude.connects = 'silent';
    await restart({ fresh: true });
    await later(60_000);
    dash = await startDash();
    await restart({ fresh: true });
    await later(60_000);
    expect(dash.restored()).toEqual([]);
    claude.connects = 'yes';
    await restart({ fresh: true });
    await dash.list();
    expect(dash.restored()).toEqual(['reconnected']);
    claude.connects = 'silent';
    await restart({ fresh: true });
    await later(60_000);
    expect(dash.restored()).toEqual(['reconnected', 'lost']);
    claude.connects = 'yes';
    await restart({ fresh: true });
    claude.disconnect(job());
    await dash.listEarly();
    expect(dash.restored()).toEqual(['reconnected', 'lost', 'off_by_person']);
    await restart({ fresh: true });
    await later(60_000);
    expect(dash.restored()).toHaveLength(3);
  });

  it('is one loss though the person asks for it again and restarts before it is back', async () => {
    claude.connects = 'silent';
    await restart({ fresh: true });
    await later(60_000);
    expect(dash.restored()).toEqual(['lost']);
    await restart({ fresh: true });
    await dash.list();
    dash.remoteControlService.askAgain(taskId);
    await restart({ fresh: true });
    await later(60_000);
    expect(dash.restored()).toEqual(['lost']);
  });

  it('comes back in the job after one that crashed and is no longer listed', async () => {
    claude.end(job());
    claude.jobs.clear();
    await dash.list();
    expect(dash.shown()).toBe('not connected');
    await dash.sessions.start(taskId);
    await dash.list();
    expect(dash.shown()).toBe(link());
  });

  it('comes back after a sleep, a Dash restart and a fresh restart in turn', async () => {
    await dash.sessions.stop(taskId, 'manual');
    await dash.list();
    dash = await startDash();
    await dash.list();
    await restart({ fresh: true });
    await dash.list();
    expect(dash.shown()).toBe(link());
    expect(notices()).toEqual([]);
  });

  it('survives a listing that cannot read the state of its job', async () => {
    fs.writeFileSync(path.join(root, 'claude', 'jobs', job().id, 'state.json'), '{"brid');
    await later(60_000);
    await restart({ fresh: true });
    await dash.list();
    expect(dash.shown()).toBe(link());
  });

  const restarts: [string, () => Promise<unknown>][] = [
    ['a fresh restart', () => restart({ fresh: true })],
    ['a restart that resumes', () => restart()],
    [
      'a sleep and a wake',
      async () => {
        await dash.sessions.stop(taskId, 'manual');
        await dash.sessions.start(taskId);
      },
    ],
    ["a restart by Claude Code's own supervisor", () => claude.cli(['respawn', job().id])],
  ];

  it.each(restarts)(
    'stays off after they turned it off in the session, through %s',
    async (_, again) => {
      // In a job that itself started with it on.
      await restart({ fresh: true });
      await dash.list();
      claude.disconnect(job());
      await dash.list();
      await again();
      await later(60_000);
      expect(job().pid).toBeDefined();
      expect(link()).toBeUndefined();
      expect(dash.shown()).toBeUndefined();
      expect(notices()).toEqual([]);
    },
  );

  it.each([
    ['restarts it', () => restart({ fresh: true })],
    [
      'wakes it, asleep since',
      async () => {
        claude.end(job());
        dash = await startDash();
        await dash.sessions.start(taskId);
      },
    ],
    [
      'starts, then restarts it',
      async () => {
        dash = await startDash();
        await dash.list();
        await restart({ fresh: true });
      },
    ],
  ])('stays off when they turned it off before Dash %s, unlisted', async (_, start) => {
    claude.disconnect(job());
    await start();
    await dash.list();
    expect(job().pid).toBeDefined();
    expect(link()).toBeUndefined();
    expect(notices()).toEqual([]);
  });

  it('stays off when it came back and they turned it off, both while Dash was closed', async () => {
    await restart({ fresh: true });
    claude.disconnect(job());
    dash = await startDash();
    await restart({ fresh: true });
    await dash.list();
    expect(link()).toBeUndefined();
    expect(dash.shown()).toBeUndefined();
  });

  it('is on again once they turn it on after turning it off', async () => {
    claude.disconnect(job());
    await dash.list();
    claude.connect(job());
    await dash.list();
    await restart({ fresh: true });
    await dash.list();
    expect(dash.shown()).toBe(link());
  });

  it('that a policy turned off is still wanted: told why, once, and on at the next start', async () => {
    claude.turnOffByPolicy(job());
    await dash.list();
    await later(60_000);
    expect(dash.shown()).toBe('not connected');
    expect(notices()).toEqual([
      expect.stringMatching(/^Remote control went off in Fix login\. .*organization's policy\./),
    ]);
    await restart({ fresh: true });
    await dash.list();
    expect(dash.shown()).toBe(link());
  });

  it('that went with no word why stays off, and the person is told', async () => {
    claude.setBridge(job().id, undefined);
    await dash.list();
    // The transcript may be a moment behind the state.
    expect(notices()).toEqual([]);
    await later(5_000);
    expect(notices()).toHaveLength(1);
    await restart({ fresh: true });
    await later(60_000);
    expect(link()).toBeUndefined();
    expect(notices()).toHaveLength(1);
  });

  it.each(restarts)(
    'that cannot reconnect after %s is told once, and its dead link is not shown',
    async (_, again) => {
      claude.connects = 'fails';
      await again();
      await dash.listEarly();
      expect(dash.shown()).toBe('not connected');
      expect(notices()).toEqual([]);
      await dash.list();
      expect(dash.shown()).toBe('not connected');
      expect(notices()).toEqual([expect.stringContaining("Couldn't reconnect")]);
      // Nor again at the next ones, nor after Dash's.
      await again();
      await dash.listEarly();
      expect(dash.shown()).toBe('not connected');
      await later(60_000);
      await again();
      await dash.listEarly();
      await dash.list();
      expect(dash.shown()).toBe('not connected');
      expect(notices()).toHaveLength(1);
      await restart({ fresh: true });
      dash = await startDash();
      await later(60_000);
      expect(notices()).toHaveLength(1);
      // A link that comes is told of again when it goes.
      claude.connects = 'yes';
      await restart({ fresh: true });
      await dash.list();
      expect(dash.shown()).toBe(link());
      claude.connects = 'fails';
      await restart({ fresh: true });
      await dash.list();
      expect(notices()).toHaveLength(2);
    },
  );

  it('is shown once the new process says it is connected, by itself', async () => {
    await restart({ fresh: true });
    await dash.listEarly();
    expect(link()).toBeDefined();
    expect(dash.shown()).toBe('not connected');
    claude.finishConnecting();
    await vi.advanceTimersByTimeAsync(5_000);
    await vi.waitFor(() => expect(dash.shown()).toBe(link()));
    expect(notices()).toEqual([]);
  });

  it.each([
    ['', () => {}],
    [', in a conversation that says nothing of it since a /clear', () => claude.clear(job())],
  ])('is shown at once to a Dash that starts while it is up%s', async (_, change) => {
    change();
    vi.setSystemTime(Date.now() + 60_000);
    dash = await startDash();
    await dash.list();
    expect(dash.shown()).toBe(link());
  });

  it.each([
    ['at once', async () => {}],
    [
      'when Dash was closed and its session slept since',
      async () => {
        claude.end(job());
        dash = await startDash();
      },
    ],
  ])('stays off when they ended it from their phone, %s', async (_, meanwhile) => {
    claude.endElsewhere(job());
    await meanwhile();
    await restart({ fresh: true });
    await later(60_000);
    expect(link()).toBeUndefined();
    expect(dash.shown()).toBeUndefined();
    expect(notices()).toEqual([]);
  });

  it('is on when they turned it on again while Dash was closed, in the session that runs', async () => {
    claude.disconnect(job());
    await dash.list();
    claude.connect(job());
    dash = await startDash();
    await restart({ fresh: true });
    await dash.list();
    expect(dash.shown()).toBe(link());
  });

  it('stays off when they turned it on while Dash was closed, and the session slept since', async () => {
    claude.disconnect(job());
    await dash.list();
    claude.connect(job());
    claude.end(job());
    dash = await startDash();
    await restart({ fresh: true });
    await later(60_000);
    expect(link()).toBeUndefined();
    expect(dash.wanted()).toBe(false);
  });

  it('does not hold up a start when reading it fails', async () => {
    await dash.sessions.stop(taskId, 'manual');
    vi.spyOn(dash.remoteControlService, 'settle').mockRejectedValue(new Error('unreadable'));
    await expect(dash.sessions.start(taskId)).resolves.toBeDefined();
    expect(job().pid).toBeDefined();
  });

  it('that never comes back is told a minute after the start, though Dash quit meanwhile', async () => {
    claude.connects = 'silent';
    await restart({ fresh: true });
    await dash.list();
    dash = await startDash();
    await dash.list();
    expect(notices()).toEqual([]);
    // By its own timer: with no window on screen the next poll is minutes off.
    await vi.advanceTimersByTimeAsync(60_000);
    await dash.list();
    expect(notices()).toEqual([expect.stringContaining("didn't connect in Fix login")]);
  });

  it.each([
    ['', async () => {}],
    [' and Dash quit', async () => void (dash = await startDash())],
  ])('is still wanted when a resumed session slept before its link came%s', async (_, then) => {
    claude.connects = 'silent';
    await restart();
    await dash.listEarly();
    await dash.sessions.stop(taskId, 'manual');
    await dash.list();
    await then();
    claude.connects = 'yes';
    await dash.sessions.start(taskId);
    await dash.list();
    expect(dash.wanted()).toBe(true);
    expect(dash.shown()).toBe(link());
    expect(notices()).toEqual([]);
  });

  it('is not told of a session put to sleep before its link came', async () => {
    claude.connects = 'silent';
    await restart({ fresh: true });
    await dash.sessions.stop(taskId, 'manual');
    await later(60_000);
    expect(notices()).toEqual([]);
  });

  it('notifies on the desktop only behind another app, and with notifications on', async () => {
    const lose = async () => {
      claude.turnOffByPolicy(job());
      await dash.list();
      claude.connect(job());
      await dash.list();
    };
    await lose();
    expect(m.notifyDesktop).not.toHaveBeenCalled();
    m.focused = false;
    await lose();
    expect(m.notifyDesktop).toHaveBeenCalledOnce();
    dash.hookServer.setDesktopNotification({ enabled: false });
    await lose();
    expect(m.notifyDesktop).toHaveBeenCalledOnce();
  });

  it('is written to the settings file by a later listing when it could not be at once', async () => {
    dash.db.setTaskRemoteControl(taskId, 'on');
    await restart({ fresh: true });
    await dash.list();
    const file = job().settings;
    const folder = path.dirname(file);
    fs.renameSync(folder, `${folder}-gone`);
    fs.writeFileSync(folder, 'in the way');
    claude.disconnect(job());
    await dash.list();
    fs.rmSync(folder);
    fs.renameSync(`${folder}-gone`, folder);
    expect(settingOf()).toBe(true);
    await dash.list();
    expect(settingOf()).toBe(false);
  });

  describe('turned off from Dash’s menu', () => {
    it.each([
      ['wakes', async () => void (await dash.sessions.start(taskId))],
      ['is restarted fresh', async () => void (await restart({ fresh: true }))],
      [
        'wakes after a Dash restart',
        async () => {
          dash = await startDash();
          await dash.sessions.start(taskId);
        },
      ],
    ])('while its session sleeps, is off when it %s', async (_, start) => {
      await dash.sessions.stop(taskId, 'manual');
      await dash.list();
      expect(dash.shown()).toBe('not connected');
      expect(await dash.sessions.disableRemoteControl(taskId)).toEqual({ panel: false });
      await start();
      await later(60_000);
      expect(job().pid).toBeDefined();
      expect(dash.wanted()).toBe(false);
      expect(settingOf()).toBe(false);
    });

    it('is off at once when it is not connected, and says so if Claude Code reconnects it', async () => {
      claude.connects = 'fails';
      await claude.cli(['respawn', job().id]);
      await dash.list();
      expect(await dash.sessions.disableRemoteControl(taskId)).toEqual({ panel: false });
      expect(dash.shown()).toBeUndefined();
      expect(settingOf()).toBe(false);
      m.broadcast.mockClear();
      // Its state still names the bridge, which Claude Code goes back to.
      claude.connects = 'yes';
      await claude.cli(['respawn', job().id]);
      await later(5_000);
      await later(60_000);
      expect(dash.shown()).toBe(link());
      expect(notices()).toEqual([expect.stringContaining('is on again in Fix login')]);
      await restart({ fresh: true });
      await dash.list();
      expect(link()).toBeUndefined();
    });

    it('is refused while the link Dash asked for is on its way, and possible once it isn’t', async () => {
      claude.turnOffByPolicy(job());
      await dash.list();
      const state = () => dash.remoteControlService.getAllStates()[taskId];
      dash.remoteControlService.expectLink(taskId);
      expect(state()).toEqual({ url: null, connecting: true });
      await dash.list();
      expect(state()).toEqual({ url: null, connecting: true });
      await expect(dash.sessions.disableRemoteControl(taskId)).rejects.toThrow(/still connecting/);
      // No link came.
      await vi.advanceTimersByTimeAsync(15_000);
      expect(state()).toEqual({ url: null });
      expect(await dash.sessions.disableRemoteControl(taskId)).toEqual({ panel: false });
      expect(dash.wanted()).toBe(false);
      // One that comes ends the wait.
      dash.remoteControlService.expectLink(taskId);
      claude.connect(job());
      await dash.list();
      expect(state()).toEqual({ url: link() });
    });

    it('is left to the session while it is linked, and refused with no terminal to do it in', async () => {
      await expect(dash.sessions.disableRemoteControl(taskId)).rejects.toThrow(/Open the task/);
      expect(dash.shown()).toBe(link());
    });
  });
});

describe('remote control that is on for every session by the person’s default', () => {
  beforeEach(async () => {
    claude.setUserDefault(true);
    await dash.sessions.start(taskId);
    await dash.list();
    expect(dash.shown()).toBe(link());
  });

  it('is no choice for the task: with the default off, its next session starts without', async () => {
    claude.setUserDefault(false);
    dash = await startDash();
    await dash.list();
    await restart({ fresh: true });
    await later(60_000);
    expect(link()).toBeUndefined();
    expect(dash.shown()).toBeUndefined();
    expect(notices()).toEqual([]);
  });

  it('stays off in a task where they disconnected it', async () => {
    claude.disconnect(job());
    await dash.list();
    await restart({ fresh: true });
    await dash.list();
    expect(link()).toBeUndefined();
  });
});

it('comes back when the person turned it on just before the restart, unlisted', async () => {
  await dash.sessions.start(taskId);
  await dash.list();
  claude.connect(job());
  await restart({ fresh: true });
  await dash.list();
  expect(link()).toBeDefined();
  expect(dash.shown()).toBe(link());
});

it('a task that never had it restarts without, and leaves it to Claude Code’s own default', async () => {
  await dash.sessions.start(taskId);
  await restart({ fresh: true });
  await later(60_000);
  expect(dash.shown()).toBeUndefined();
  expect(settingOf()).toBeUndefined();
  expect(notices()).toEqual([]);
});

describe('remote control asked for over dashctl', () => {
  const status = () => dash.remoteControlService.statusOf(taskId);
  const connecting = { wanted: true, state: 'connecting', url: null };
  const configure = (remoteControl: boolean) => dash.sessions.relaunch(taskId, { remoteControl });
  const spoil = (state = '{"brid') =>
    fs.writeFileSync(path.join(root, 'claude', 'jobs', job().id, 'state.json'), state);

  it('before the first start is on from the first session', async () => {
    dash.remoteControlService.want(taskId, true);
    expect(status()).toEqual({ wanted: true, state: 'off', url: null });
    await dash.sessions.start(taskId);
    expect(settingOf()).toBe(true);
    expect(status()).toEqual(connecting);
    await dash.list();
    expect(link()).toBeDefined();
    expect(status()).toEqual({ wanted: true, state: 'on', url: link() });
    expect(notices()).toEqual([]);
    // There was none before to bring back; the next start has one.
    expect(dash.restored()).toEqual([]);
    await restart();
    await dash.list();
    expect(dash.restored()).toEqual(['reconnected']);
  });

  it('is connecting though a listing ran while its first job was dispatched', async () => {
    dash.remoteControlService.want(taskId, true);
    m.claude = async (args) => {
      if (args[0] === '--bg') await dash.listEarly();
      return claude.cli(args);
    };
    await dash.sessions.start(taskId);
    expect(status()).toEqual(connecting);
  });

  it.each([
    ['says why it refuses', 'fails', "Couldn't reconnect to your Remote Control session."],
    ['refuses without a word', 'silent', 'Its session started without a link.'],
  ] as const)('is told apart from being on where Claude Code %s', async (_, how, notice) => {
    claude.connects = how;
    dash.remoteControlService.want(taskId, true);
    await expect(dash.sessions.start(taskId)).resolves.toBeDefined();
    expect(status()).toEqual(connecting);
    await later(60_000);
    expect(job().pid).toBeDefined();
    expect(status()).toEqual({ wanted: true, state: 'off', url: null });
    expect(notices()).toEqual([
      `Remote control didn't connect in Fix login. ${notice} Turn it on from the task's menu.`,
    ]);
  });

  describe('with a link its transcript says nothing of', () => {
    const OWN = 'cse_own1';
    beforeEach(() => {
      claude.connects = 'silent';
    });
    const startAndConnect = async () => {
      await dash.sessions.start(taskId);
      await dash.list();
      claude.setBridge(job().id, OWN);
      await dash.list();
    };

    it.each([
      ['asked for', true],
      ['on in the person’s Claude Code', null],
    ])('is on as soon as a process that had none names it, %s', async (_, wanted) => {
      if (wanted) dash.remoteControlService.want(taskId, true);
      else claude.setUserDefault(true);
      await startAndConnect();
      expect(status()).toEqual({ wanted, state: 'on', url: link() });
      expect(notices()).toEqual([]);
    });

    it.each([
      ['woken', () => dash.sessions.start(taskId)],
      // As the supervisor does with one that crashed: the same job, and nothing in its state says so.
      ['started again after a crash', () => claude.cli(['respawn', job().id])],
    ])(
      'waits its first minute in a process %s, whose state still names the old one',
      async (_, again) => {
        dash.remoteControlService.want(taskId, true);
        await startAndConnect();
        claude.end(job());
        await dash.list();
        await again();
        await dash.list();
        expect(job().pid).toBeDefined();
        expect(status()).toEqual(connecting);
        await later(60_000);
        expect(status()).toEqual({ wanted: true, state: 'on', url: link() });
      },
    );
  });

  it('is told as gone off, to turn on again, once it was on, though it went before Dash looked', async () => {
    dash.remoteControlService.want(taskId, true);
    await dash.sessions.start(taskId);
    claude.finishConnecting();
    claude.turnOffByPolicy(job());
    await dash.list();
    expect(notices()).toEqual([expect.stringMatching(/went off in Fix login.*Turn it on again/)]);
  });

  it('is off, not connecting, after a start that was refused', async () => {
    dash.remoteControlService.want(taskId, true);
    m.claude = async () => {
      throw new Error('no');
    };
    await expect(dash.sessions.start(taskId)).rejects.toThrow();
    expect(status()).toEqual({ wanted: true, state: 'off', url: null });
  });

  it('goes off with a restart, though the person had turned it on in the session', async () => {
    await dash.sessions.start(taskId);
    claude.connect(job());
    await dash.list();
    expect(status()).toEqual({ wanted: true, state: 'on', url: link() });
    await configure(false);
    await later(60_000);
    expect(link()).toBeUndefined();
    expect(status()).toEqual({ wanted: false, state: 'off', url: null });
    expect(notices()).toEqual([]);
  });

  it('comes on with a restart, though the person had turned it off in the session', async () => {
    await dash.sessions.start(taskId);
    claude.connect(job());
    await dash.list();
    claude.disconnect(job());
    await dash.list();
    expect(status()).toEqual({ wanted: false, state: 'off', url: null });
    await configure(true);
    await later(60_000);
    expect(link()).toBeDefined();
    expect(status()).toEqual({ wanted: true, state: 'on', url: link() });
  });

  it.each([true, false])(
    'to be %s while its first session starts the other way goes for that session too',
    async (on) => {
      dash.remoteControlService.want(taskId, !on);
      let asked: Promise<unknown> | undefined;
      m.claude = async (args) => {
        // The settings file is written by now, and the job on no row yet.
        if (args[0] === '--bg') asked ??= configure(on);
        return claude.cli(args);
      };
      await dash.sessions.start(taskId);
      await asked;
      await later(60_000);
      expect(settingOf()).toBe(on);
      expect(!!link()).toBe(on);
      expect(status()).toEqual({ wanted: on, state: on ? 'on' : 'off', url: link() ?? null });
      expect(notices()).toEqual([]);
    },
  );

  it.each([true, false])(
    'to be %s between the end of a job and the next, in a restart, goes for the next too',
    async (on) => {
      dash.remoteControlService.want(taskId, !on);
      await dash.sessions.start(taskId);
      await dash.list();
      let asked: Promise<unknown> | undefined;
      m.claude = async (args) => {
        if (args[0] === '--bg') asked ??= configure(on);
        return claude.cli(args);
      };
      await restart();
      await asked;
      await later(60_000);
      expect(settingOf()).toBe(on);
      expect(!!link()).toBe(on);
      expect(notices()).toEqual([]);
    },
  );

  it('is stored off from the menu while a session starts with it, which may still connect', async () => {
    dash.remoteControlService.want(taskId, true);
    let off: Promise<unknown> | undefined;
    m.claude = async (args) => {
      if (args[0] === '--bg' && !off) {
        off = dash.sessions.disableRemoteControl(taskId);
      }
      return claude.cli(args);
    };
    await dash.sessions.start(taskId);
    expect(await off).toEqual({ panel: false, mayStillBeOn: true });
    await later(60_000);
    expect(status()).toEqual({ wanted: false, state: 'on', url: link() });
    await restart();
    await later(60_000);
    expect(link()).toBeUndefined();
    expect(status()).toEqual({ wanted: false, state: 'off', url: null });
  });

  it('is stored off from the menu after a start that failed', async () => {
    dash.remoteControlService.want(taskId, true);
    m.claude = async () => {
      throw new Error('no');
    };
    await expect(dash.sessions.start(taskId)).rejects.toThrow();
    expect(await dash.sessions.disableRemoteControl(taskId)).toEqual({ panel: false });
    expect(status().wanted).toBe(false);
  });

  it('is stored without starting a session again in a task archived while it waited', async () => {
    await dash.sessions.start(taskId);
    m.claude = async (args) => {
      if (args[0] === 'stop') dash.db.archiveTask(taskId);
      return claude.cli(args);
    };
    const [, asked] = await Promise.all([dash.sessions.stop(taskId, 'manual'), configure(true)]);
    expect(asked).toBeNull();
    expect(claude.dispatched).toHaveLength(1);
    expect(status().wanted).toBe(true);
  });

  it('is stored without starting a session where there is none', async () => {
    expect(await configure(true)).toBeNull();
    expect(claude.jobs.size).toBe(0);
    expect(status()).toEqual({ wanted: true, state: 'off', url: null });
  });

  it('stays as it was when the session does not end in time for its restart', async () => {
    await dash.sessions.start(taskId);
    m.claude = (args) => (args[0] === 'stop' ? new Promise<string>(() => {}) : claude.cli(args));
    const refused = expect(configure(true)).rejects.toThrow(/took longer/);
    await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThan(0));
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    await refused;
    m.claude = claude.cli;
    expect(status().wanted).toBeNull();
  });

  it('is not counted as brought back by the start after a first one that failed', async () => {
    dash.remoteControlService.want(taskId, true);
    m.claude = async () => {
      throw new Error('no');
    };
    await expect(dash.sessions.start(taskId)).rejects.toThrow();
    m.claude = claude.cli;
    await dash.sessions.start(taskId);
    await dash.list();
    expect(status().state).toBe('on');
    expect(dash.restored()).toEqual([]);
  });

  describe('in a job whose state Dash cannot read', () => {
    it.each([
      ['is garbage', '{"brid'],
      ['names a link of another form', '{"bridgeSessionId":"new-1"}'],
    ])('is unknown a minute after the start when it %s, until it reads', async (_, state) => {
      dash.remoteControlService.want(taskId, true);
      await dash.sessions.start(taskId);
      const readable = fs.readFileSync(
        path.join(root, 'claude', 'jobs', job().id, 'state.json'),
        'utf8',
      );
      spoil(state);
      await dash.listEarly();
      expect(status()).toEqual(connecting);
      expect(dash.remoteControlService.isAwaited(taskId)).toBe(true);
      vi.setSystemTime(Date.now() + 60_000);
      await dash.listEarly();
      expect(status()).toEqual({ wanted: true, state: 'unknown', url: null });
      expect(dash.remoteControlService.isAwaited(taskId)).toBe(false);
      expect(notices()).toEqual([]);
      spoil(readable);
      await dash.list();
      expect(status()).toEqual({ wanted: true, state: 'on', url: link() });
    });

    const shownState = () => dash.remoteControlService.getAllStates()[taskId];
    const pastTheMinute = async () => {
      spoil();
      await dash.listEarly();
      vi.setSystemTime(Date.now() + 60_000);
      await dash.listEarly();
      expect(status().state).toBe('unknown');
    };

    it.each([
      ['it runs on', async () => {}],
      ['its process was replaced', async () => void (await claude.cli(['respawn', job().id]))],
    ])(
      'counts as maybe linked once it was, though %s, and is the session’s to turn off',
      async (_, then) => {
        dash.remoteControlService.want(taskId, true);
        await dash.sessions.start(taskId);
        await dash.list();
        await then();
        const readable = JSON.stringify({ bridgeSessionId: claude.bridge(job().id) });
        await pastTheMinute();
        expect(shownState()).toEqual({ url: null, unknown: true });
        // For its panel, which opens in a pane there is none of here.
        await expect(dash.sessions.disableRemoteControl(taskId)).rejects.toThrow(/Open the task/);
        expect(status()).toEqual({ wanted: true, state: 'unknown', url: null });
        // The person disconnects it there.
        claude.say(job(), 'local_command', 'Remote Control disconnected.');
        await dash.listEarly();
        expect(status()).toEqual({ wanted: false, state: 'off', url: null });
        expect(shownState()).toBeUndefined();
        spoil(readable);
      },
    );

    it('is not called off by the menu where Dash never saw a link, nor counted as linked', async () => {
      dash.remoteControlService.want(taskId, true);
      await dash.sessions.start(taskId);
      const readable = JSON.stringify({ bridgeSessionId: claude.bridge(job().id) });
      await pastTheMinute();
      expect(shownState()).toEqual({ url: null });
      expect(await dash.sessions.disableRemoteControl(taskId)).toEqual({
        panel: false,
        mayStillBeOn: true,
      });
      expect(status()).toEqual({ wanted: false, state: 'unknown', url: null });
      expect(settingOf()).toBe(false);
      spoil(readable);
    });

    it('is unknown too where it was never asked for, and off once the state reads', async () => {
      await dash.sessions.start(taskId);
      const never = { wanted: null, state: 'off', url: null };
      expect(status()).toEqual(never);
      spoil();
      await later(60_000);
      expect(status()).toEqual({ ...never, state: 'unknown' });
      spoil('{}');
      await dash.list();
      expect(status()).toEqual(never);
    });

    it('is off once a session nobody asked it for has ended', async () => {
      await dash.sessions.start(taskId);
      spoil();
      await later(60_000);
      expect(status().state).toBe('unknown');
      claude.end(job());
      await dash.list();
      expect(status()).toEqual({ wanted: null, state: 'off', url: null });
    });

    it('is off, and told why, when the transcript says why it went', async () => {
      dash.remoteControlService.want(taskId, true);
      await dash.sessions.start(taskId);
      await dash.list();
      claude.say(job(), 'informational', POLICY);
      const readable = JSON.stringify({ bridgeSessionId: claude.bridge(job().id) });
      spoil();
      await dash.listEarly();
      expect(status()).toEqual({ wanted: true, state: 'off', url: null });
      expect(notices()).toEqual([expect.stringMatching(/went off .*organization's policy\./)]);
      spoil(readable);
    });

    it('keeps no link of the process before, and is unknown in time', async () => {
      dash.remoteControlService.want(taskId, true);
      await dash.sessions.start(taskId);
      await dash.list();
      expect(status().state).toBe('on');
      await claude.cli(['respawn', job().id]);
      const readable = JSON.stringify({ bridgeSessionId: claude.bridge(job().id) });
      spoil();
      await dash.listEarly();
      expect(status()).toEqual(connecting);
      vi.setSystemTime(Date.now() + 60_000);
      await dash.listEarly();
      expect(status()).toEqual({ wanted: true, state: 'unknown', url: null });
      spoil(readable);
    });

    it('keeps the link of a process that has it for a minute, then is unknown', async () => {
      dash.remoteControlService.want(taskId, true);
      await dash.sessions.start(taskId);
      await dash.list();
      vi.setSystemTime(Date.now() + 600_000);
      const before = status();
      spoil();
      await dash.listEarly();
      expect(status()).toEqual(before);
      vi.setSystemTime(Date.now() + 60_000);
      await dash.listEarly();
      expect(status()).toEqual({ wanted: true, state: 'unknown', url: null });
    });
  });
});

describe('the prompt a session was started with', () => {
  const PROMPT = '- fix the login\n\n  and its test ';
  const promptOf = (args: string[]) => (args.includes('--') ? args.at(-1) : null);
  const last = () => claude.dispatched.at(-1)!;
  const failing = (verb: string) => {
    m.claude = async (args) => {
      if (args[0] === verb) throw new Error('no');
      return claude.cli(args);
    };
  };
  const unsureToasts = () =>
    m.broadcast.mock.calls
      .filter(([channel, toast]) => channel === 'app:toast' && /^prompt-unsure/.test(toast.key))
      .map(([, toast]) => toast);

  it.each([
    ['a restart', () => restart()],
    ['a change to how it launches', () => dash.sessions.relaunch(taskId)],
  ])('goes with the next one after %s that comes before it was read', async (_, again) => {
    claude.isPrompt = false;
    dash.sessions.setInitialPrompt(taskId, PROMPT);
    await dash.sessions.start(taskId);
    expect(dash.db.getPendingPrompt(taskId)).toBeNull();
    await again();
    expect(claude.dispatched).toHaveLength(2);
    expect(promptOf(last())).toBe(PROMPT);
    expect(last()).not.toContain('--resume');
    expect(dash.db.getPendingPrompt(taskId)).toBeNull();
  });

  it.each([
    ['a session that has read it', () => {}],
    [
      'one that reads it until it stops',
      () => {
        claude.isPrompt = false;
      },
    ],
  ])('is not sent again by a restart of %s, which goes on', async (_, start) => {
    start();
    dash.sessions.setInitialPrompt(taskId, PROMPT);
    await dash.sessions.start(taskId);
    const { sessionId } = job();
    m.claude = async (args) => {
      if (args[0] === 'stop' && !claude.isPrompt) claude.reach(job());
      return claude.cli(args);
    };
    await restart();
    expect(last()).toEqual(expect.arrayContaining(['--resume', sessionId]));
    expect(promptOf(last())).toBeNull();
    expect(dash.db.getPendingPrompt(taskId)).toBeNull();
  });

  it.each([['Start over'], [undefined]])(
    'does not come back in a fresh start asked for with the prompt %s',
    async (prompt) => {
      claude.isPrompt = false;
      dash.sessions.setInitialPrompt(taskId, PROMPT);
      await dash.sessions.start(taskId);
      const { promptNotSent } = await dash.sessions.restartAndStart(taskId, {
        fresh: true,
        prompt,
      });
      expect(promptNotSent).toMatchObject({ why: 'dropped', text: PROMPT });
      expect(promptOf(last())).toBe(prompt ?? null);
      expect(dash.db.getPendingPrompt(taskId)).toBeNull();
    },
  );

  it('is not sent again where the folder that would say whether it was read can’t be', async () => {
    dash.sessions.setInitialPrompt(taskId, PROMPT);
    await dash.sessions.start(taskId);
    const projects = path.join(root, 'claude', 'projects');
    fs.renameSync(projects, `${projects}-away`);
    fs.writeFileSync(projects, 'no folder');
    m.claude = async (args) => {
      if (args[0] === '--bg') {
        fs.rmSync(projects);
        fs.renameSync(`${projects}-away`, projects);
      }
      return claude.cli(args);
    };
    const { promptNotSent } = await restart();
    expect(claude.dispatched).toHaveLength(2);
    expect(promptOf(last())).toBeNull();
    expect(promptNotSent).toMatchObject({ why: 'unsure', text: PROMPT });
    expect(unsureToasts()).toEqual([
      expect.objectContaining({ whole: expect.stringContaining(PROMPT) }),
    ]);
  });

  it('goes with the next one before a newer prompt, as one message', async () => {
    claude.isPrompt = false;
    dash.sessions.setInitialPrompt(taskId, PROMPT);
    await dash.sessions.start(taskId);
    const { promptNotSent } = await dash.sessions.restartAndStart(taskId, { prompt: 'And then.' });
    expect(promptOf(last())).toBe(`${PROMPT}\n\nAnd then.`);
    expect(promptNotSent).toBeNull();
  });

  describe('where no session has started', () => {
    beforeEach(async () => {
      dash.sessions.setInitialPrompt(taskId, PROMPT);
      m.claude = async () => {
        throw new Error('no');
      };
      await expect(dash.sessions.start(taskId)).rejects.toThrow();
      m.claude = claude.cli;
    });

    it('is told to the task list, by each start that leaves it waiting, takes it or drops it', async () => {
      const { projectId } = dash.db.getTask(taskId)!;
      const told = async (work: () => Promise<unknown>) => {
        dash.taskListChanged.mockClear();
        await work().catch(() => {});
        return dash.taskListChanged.mock.calls;
      };
      failing('--bg');
      expect(await told(() => dash.sessions.start(taskId))).toEqual([[projectId]]);
      expect(await told(() => dash.sessions.dropPendingPrompt(taskId))).toEqual([[projectId]]);
      expect(await told(() => dash.sessions.start(taskId))).toEqual([]);
      dash.sessions.setInitialPrompt(taskId, PROMPT);
      m.claude = claude.cli;
      expect(await told(() => dash.sessions.start(taskId))).toEqual([[projectId]]);
    });

    it('goes before the prompt of a restart', async () => {
      await dash.sessions.restartAndStart(taskId, { prompt: 'And then.' });
      expect(promptOf(last())).toBe(`${PROMPT}\n\nAnd then.`);
    });

    it('is kept while the task is archived, and dropped only when asked to', async () => {
      const waiting = () => dash.db.getTask(taskId)!.pendingPrompt;
      dash.db.archiveTask(taskId);
      expect(waiting()).toBe(PROMPT);
      expect(await dash.sessions.dropPendingPrompt(taskId)).toBe(PROMPT);
      expect(waiting()).toBeNull();
      expect(await dash.sessions.dropPendingPrompt(taskId)).toBeNull();
      dash.db.restoreTask(taskId);
      await dash.sessions.start(taskId);
      expect(promptOf(last())).toBeNull();
    });

    it('is not dropped once a start under way sends it', async () => {
      let dropped: Promise<string | null> | undefined;
      m.claude = async (args) => {
        if (args[0] === '--bg') dropped ??= dash.sessions.dropPendingPrompt(taskId);
        return claude.cli(args);
      };
      await dash.sessions.start(taskId);
      expect(promptOf(last())).toBe(PROMPT);
      expect(await dropped).toBeNull();
    });

    it('is replaced by the prompt of a fresh one, which says so', async () => {
      const restarted = await dash.sessions.restartAndStart(taskId, {
        fresh: true,
        prompt: 'New.',
      });
      expect(promptOf(last())).toBe('New.');
      expect(restarted.promptNotSent).toMatchObject({ why: 'dropped', text: PROMPT });
    });
  });

  describe('in a conversation that exists', () => {
    let sessionId: string;
    /** Restarted with `prompt`, which its session doesn't come to. */
    const restartUnread = async (prompt: string) => {
      claude.isPrompt = false;
      await dash.sessions.restartAndStart(taskId, { prompt });
      expect(promptOf(last())).toBe(prompt);
    };
    beforeEach(async () => {
      dash.sessions.setInitialPrompt(taskId, PROMPT);
      await dash.sessions.start(taskId);
      ({ sessionId } = job());
    });

    it.each([
      ['a restart', () => restart()],
      ['a change to how it launches', () => dash.sessions.relaunch(taskId)],
      [
        'its wake after it was put to sleep',
        async () => {
          await dash.sessions.stop(taskId, 'task_archived');
          await dash.sessions.start(taskId);
        },
      ],
    ])(
      'goes with the next session of it after %s that comes before it was read',
      async (_, again) => {
        await restartUnread('Now the logout.');
        // Claude Code's own word on a command the restart cut, not the prompt's.
        claude.message(
          job(),
          'task-notification',
          '<task-notification>stopped</task-notification>',
        );
        claude.isPrompt = true;
        await again();
        expect(claude.dispatched).toHaveLength(3);
        expect(last()).toEqual(expect.arrayContaining(['--resume', sessionId]));
        expect(promptOf(last())).toBe('Now the logout.');
        // Read by now.
        await again();
        expect(claude.dispatched.map(promptOf).filter((p) => p === 'Now the logout.')).toHaveLength(
          2,
        );
        expect(unsureToasts()).toEqual([]);
      },
    );

    it('is not sent again, and the person told once, where it is a command that leaves no trace', async () => {
      await restartUnread('/compact');
      const { promptNotSent } = (await dash.sessions.relaunch(taskId))!;
      expect(promptOf(last())).toBeNull();
      expect(promptNotSent).toMatchObject({ why: 'unsure', text: '/compact' });
      expect(unsureToasts()).toHaveLength(1);
    });
  });

  it('is left to Claude Code when the first session is woken before it read it', async () => {
    claude.isPrompt = false;
    dash.sessions.setInitialPrompt(taskId, PROMPT);
    await dash.sessions.start(taskId);
    await dash.sessions.stop(taskId, 'task_archived');
    claude.isPrompt = true;
    await dash.sessions.start(taskId);
    expect(claude.dispatched).toHaveLength(1);
    expect(fs.readFileSync(claude.transcript(job()), 'utf8')).toContain('and its test');
    expect(dash.db.getPendingPrompt(taskId)).toBeNull();
  });

  const sent = () => claude.dispatched.map(promptOf);
  const sleepAndWake = async () => {
    await dash.sessions.stop(taskId, 'manual');
    return dash.sessions.start(taskId);
  };
  /** Runs `work` until the first `verb` is through, whose answer never comes: Dash ends there and is started again. */
  const dieAt = async (verb: string, work: () => Promise<unknown>) => {
    const reached = new Promise<void>((resolve) => {
      m.claude = async (args) => {
        const answer = await claude.cli(args);
        if (args[0] !== verb) return answer;
        resolve();
        return new Promise(() => {});
      };
    });
    void work().catch(() => {});
    await reached;
    m.claude = claude.cli;
    dash = await startDash();
  };

  describe('given with a restart of a conversation', () => {
    const give = (prompt: string) => dash.sessions.restartAndStart(taskId, { prompt });
    beforeEach(async () => {
      dash.sessions.setInitialPrompt(taskId, 'First.');
      await dash.sessions.start(taskId);
      claude.isPrompt = false;
    });

    it('is told as kept when the start fails, and not doubled by trying again', async () => {
      failing('--bg');
      const kept = expect.stringMatching(/no\n.*is kept.*don't send it again/);
      await expect(give('X')).rejects.toMatchObject({ message: kept });
      await expect(dash.sessions.start(taskId)).rejects.toMatchObject({ message: kept });
      await expect(give('Y')).rejects.toThrow();
      await expect(give('Y')).rejects.toThrow();
      m.claude = claude.cli;
      await give('Y');
      expect(sent()).toEqual(['First.', 'X\n\nY']);
    });

    it('is not doubled by giving it again before it was read', async () => {
      await give('X');
      await give('X');
      expect(sent()).toEqual(['First.', 'X', 'X']);
    });

    it('is named when --fresh drops it and the start fails', async () => {
      await give('X');
      failing('--bg');
      await expect(
        dash.sessions.restartAndStart(taskId, { fresh: true, prompt: 'New.' }),
      ).rejects.toThrow(/is kept[^]*--fresh dropped it\. It was:\nX$/);
    });

    it.each(['Unknown command: /nosuch', 'UserPromptSubmit operation blocked by hook: no'])(
      'is sent once where Claude Code answered it with "%s"',
      async (answer) => {
        await give('/nosuch now');
        claude.say(job(), 'informational', answer);
        expect(await sleepAndWake()).toMatchObject({
          promptNotSent: { why: 'unsure', text: '/nosuch now' },
        });
        expect(await sleepAndWake()).toMatchObject({ promptNotSent: null });
        await restart();
        expect(sent()).toEqual(['First.', '/nosuch now', null]);
        expect(unsureToasts()).toHaveLength(1);
      },
    );

    it('is told of each time Dash can’t tell, though the jobs of a session share an id', async () => {
      await give('/compact one');
      await sleepAndWake();
      claude.message(job(), 'human', 'hello');
      await give('/compact two');
      await sleepAndWake();
      expect(unsureToasts().map(({ whole }) => whole)).toEqual([
        expect.stringMatching(/one$/),
        expect.stringMatching(/two$/),
      ]);
    });

    it('is told of where --fresh or another settings file replaces its session', async () => {
      await give('/compact');
      const file = path.join(root, 'claude', 'jobs', job().id, 'state.json');
      const state = JSON.parse(fs.readFileSync(file, 'utf8'));
      fs.writeFileSync(file, JSON.stringify({ ...state, respawnFlags: ['--name', 'x'] }));
      const unsure = { promptNotSent: { why: 'unsure', text: '/compact' } };
      expect(await dash.sessions.start(taskId)).toMatchObject(unsure);
      expect(unsureToasts()).toHaveLength(1);
      claude.message(job(), 'human', 'hello');
      await give('/compact');
      expect(await dash.sessions.restartAndStart(taskId, { fresh: true })).toMatchObject(unsure);
      expect(unsureToasts()).toHaveLength(2);
    });

    it.each([
      ['a command', '/code-review', 'Then this.'],
      ['a prompt', 'Then this.', '/code-review'],
    ])('is %s that no other joins where either is a command', async (_, first, second) => {
      await give(first === '/code-review' ? '/review-it 12' : first);
      const { id } = job();
      m.broadcast.mockClear();
      await expect(give(second)).rejects.toMatchObject({
        code: 'CONFLICT',
        message: expect.stringMatching(/hasn't read.*nothing was restarted.*--fresh/),
      });
      expect(job()).toMatchObject({ id, pid: expect.any(Number) });
      expect(claude.dispatched).toHaveLength(2);
      expect(m.broadcast).not.toHaveBeenCalledWith('app:toast', expect.anything());
      claude.isPrompt = true;
      await dash.sessions.restartAndStart(taskId, { fresh: true, prompt: second });
      expect(promptOf(last())).toBe(second);
    });

    it.each([
      ['is sent once though the job was just made, and is', 'working', ['First.', 'X']],
      ['is sent again where the job failed right away, and is', 'failed', ['First.', 'X', 'X']],
    ])('%s listed without a process', async (_, state, prompts) => {
      await give('X');
      m.claude = async (args) => {
        const answer = await claude.cli(args);
        if (args[0] !== 'agents' || claude.dispatched.length > 2) return answer;
        const rows = JSON.parse(answer) as object[];
        return JSON.stringify(
          rows.map((row) => ({
            ...row,
            state,
            pid: undefined,
            status: undefined,
            startedAt: Date.now(),
          })),
        );
      };
      await dash.sessions.start(taskId);
      expect(sent()).toEqual(prompts);
    });

    it.each([false, true])(
      'is sent though an earlier job had the same text and is still listed (fresh: %s)',
      async (fresh) => {
        claude.isPrompt = true;
        const text = 'Resume: read HANDOFF.md';
        await dash.sessions.restartAndStart(taskId, { fresh, prompt: text });
        failing('rm');
        await dash.sessions.restartAndStart(taskId, { fresh, prompt: text });
        await dash.sessions.restartAndStart(taskId, { fresh: true, prompt: 'Something else.' });
        m.claude = claude.cli;
        await dash.sessions.restartAndStart(taskId, { fresh: true, prompt: text });
        expect(sent()).toEqual(['First.', text, text, 'Something else.', text]);
        expect(dash.db.getPendingPrompt(taskId)).toBeNull();
      },
    );

    it('waits since it was first given where no job got it, and anew once one did', async () => {
      failing('--bg');
      await expect(give('X')).rejects.toThrow();
      const first = dash.db.getPendingPromptSince(taskId)!;
      vi.setSystemTime(Date.now() + 1000);
      await expect(give('X')).rejects.toThrow();
      expect(dash.db.getPendingPromptSince(taskId)).toBe(first);
      m.claude = claude.cli;
      await dash.sessions.start(taskId);
      failing('--bg');
      await expect(give('X')).rejects.toThrow();
      expect(dash.db.getPendingPrompt(taskId)).toBe('X');
      expect(dash.db.getPendingPromptSince(taskId)).toBeGreaterThan(first);
      // The one it waited with first is not the job it waits for now.
      m.claude = claude.cli;
      await dash.sessions.start(taskId);
      expect(sent()).toEqual(['First.', 'X', 'X']);
    });

    it('stays in its new conversation where the deadline passes in claude rm', async () => {
      const old = job().sessionId;
      await dash.sessions.restartAndStart(taskId, { fresh: true, prompt: 'New topic.' });
      let failed!: Promise<unknown>;
      await new Promise<void>((reached) => {
        m.claude = async (args) => {
          const answer = await claude.cli(args);
          if (args[0] !== 'rm') return answer;
          reached();
          return new Promise(() => {});
        };
        failed = expect(dash.sessions.relaunch(taskId)).rejects.toThrow(/took longer/);
      });
      await vi.advanceTimersByTimeAsync(3_600_000);
      await failed;
      m.claude = claude.cli;
      await dash.sessions.start(taskId);
      expect(sent()).toEqual(['First.', 'New topic.', 'New topic.']);
      expect(last()).not.toContain(old);
    });

    it('is refused for a task whose project is archived, naming the project', async () => {
      dash.db.setProjectArchived(dash.db.getTask(taskId)!.projectId, true);
      await expect(give('X')).rejects.toThrow(/'s project is archived.*Restore the project first/);
    });

    it('is shown to the person where a queued restart with it is refused', async () => {
      await give('X');
      await expect(dash.sessions.assertTakesPrompt(taskId, '/code-review')).rejects.toThrow(
        /hasn't read/,
      );
      await dash.sessions.assertTakesPrompt(taskId, 'Y');
      m.broadcast.mockClear();
      await expect(
        dash.sessions.restartAndStart(taskId, { prompt: '/code-review', isQueued: true }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      expect(m.broadcast).toHaveBeenCalledWith(
        'app:toast',
        expect.objectContaining({ whole: expect.stringMatching(/\n\n\/code-review$/) }),
      );
      expect(claude.dispatched).toHaveLength(2);
    });

    it.each(['stop', 'rm'])('survives Dash ending in the claude %s of a restart', async (verb) => {
      await give('X');
      await dieAt(verb, () => restart());
      expect((await dash.sessions.start(taskId)).promptNotSent).toBeNull();
      expect(sent()).toEqual(['First.', 'X', 'X']);
      expect(claude.jobs.size).toBe(1);
    });

    it('survives Dash ending before the claude rm of a restart, and leaves no job behind', async () => {
      await give('X');
      const { sessionId } = job();
      const rm = new Promise<void>((resolve) => {
        m.claude = async (args) => {
          if (args[0] !== 'rm') return claude.cli(args);
          resolve();
          return new Promise(() => {});
        };
      });
      void restart().catch(() => {});
      await rm;
      m.claude = claude.cli;
      dash = await startDash();
      await dash.sessions.start(taskId);
      expect(sent()).toEqual(['First.', 'X', 'X']);
      expect(last()).toEqual(expect.arrayContaining(['--resume', sessionId]));
      expect([...claude.jobs.keys()]).toEqual([dash.db.getTask(taskId)!.jobId]);
    });
  });

  it.each([true, false])(
    'is not sent again by a Dash that ended as its job was made (read: %s)',
    async (isRead) => {
      claude.isPrompt = isRead;
      dash.sessions.setInitialPrompt(taskId, 'X');
      await dieAt('--bg', () => dash.sessions.start(taskId));
      await dash.sessions.start(taskId);
      expect(sent()).toEqual(['X']);
      expect(claude.jobs.size).toBe(1);
      expect(dash.db.getPendingPrompt(taskId)).toBeNull();
      expect(dash.db.getTask(taskId)!.jobId).toBe([...claude.jobs.keys()][0]);
    },
  );

  it('is not dropped once a job Dash didn’t record has it', async () => {
    dash.sessions.setInitialPrompt(taskId, 'X');
    await dieAt('--bg', () => dash.sessions.start(taskId));
    expect(await dash.sessions.dropPendingPrompt(taskId)).toBeNull();
    expect(dash.db.getTask(taskId)!.jobId).toBe([...claude.jobs.keys()][0]);
    await dash.sessions.start(taskId);
    expect(sent()).toEqual(['X']);
  });

  it('is not sent again where its job lands after the start was given up on', async () => {
    const { START_DEADLINE_MS } = await import('../TaskSessionService');
    dash.sessions.setInitialPrompt(taskId, 'X');
    let land!: () => void;
    const landing = new Promise<void>((resolve) => (land = resolve));
    let start!: Promise<void>;
    await new Promise<void>((asked) => {
      m.claude = async (args) => {
        if (args[0] === '--bg') {
          asked();
          await landing;
        }
        return claude.cli(args);
      };
      start = expect(dash.sessions.start(taskId)).rejects.toThrow(/took longer/);
    });
    await vi.advanceTimersByTimeAsync(START_DEADLINE_MS);
    await start;
    m.claude = claude.cli;
    land();
    await vi.waitFor(() => expect(dash.db.getTask(taskId)!.jobId).not.toBeNull());
    await dash.sessions.start(taskId);
    expect(sent()).toEqual(['X']);
    expect(job().pid).toBeDefined();
  });

  it('is not sent again once it was worked on, though its transcript is gone since', async () => {
    dash.sessions.setInitialPrompt(taskId, PROMPT);
    await dash.sessions.start(taskId);
    dash.db.sqlite().prepare('UPDATE task_sessions SET total_tokens = 500').run();
    fs.rmSync(path.join(root, 'claude', 'projects'), { recursive: true });
    await restart();
    expect(claude.dispatched).toHaveLength(2);
    expect(promptOf(last())).toBeNull();
  });
});
