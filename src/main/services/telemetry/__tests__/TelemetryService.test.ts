import { PostHog } from 'posthog-node';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import os from 'os';
import path from 'path';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';

import { ExpectedError, setFaultSink } from '@shared/caught';
import { errorParts } from '@shared/telemetry';
import { checkMemoryFrontmatter } from '@main/claudeContract/agentFileSchemas';
import { beforeSend } from '../exceptionReport';
import { TelemetryService, type TelemetryServiceDeps } from '../TelemetryService';
import { registerNames } from '../telemetryEvent';
import type { RealData } from '@main/utils/realData';

registerNames('channel', ['git:push', ...Array.from({ length: 40 }, (_, i) => `git:c${i}`)]);
registerNames('command', ['tasks.list', 'tasks.create']);

/** The run each test's service sees: its data folder, packaging and `--real-data`. */
const env: { userData: string; isPackaged: boolean; realData: RealData } = {
  userData: '',
  isPackaged: true,
  realData: 'off',
};

/** Where an unpackaged Dash runs from, its working directory elsewhere. */
const APP_ROOT = path.join(os.homedir(), 'repos', 'dash');

const captured = vi.fn();
const exceptions = vi.fn();
const shutdowns = vi.fn(async () => {});
const client = {
  capture: captured,
  captureException: exceptions,
  flush: vi.fn(async () => {}),
  shutdown: shutdowns,
};
const constructed = vi.fn<NonNullable<TelemetryServiceDeps['createClient']>>(() => client);

/** A run of the service, its PostHog client the fake above. */
const service = () =>
  new TelemetryService({
    createClient: constructed,
    userData: () => env.userData,
    isPackaged: () => env.isPackaged,
    version: () => '0.0.0',
    realData: () => env.realData,
  });

beforeEach(() => {
  env.userData = mkdtempSync(path.join(os.tmpdir(), 'dash-telemetry-test-'));
  constructed.mockClear();
  captured.mockClear();
  exceptions.mockClear();
  shutdowns.mockClear();
  env.isPackaged = true;
  env.realData = 'off';
  delete process.env.TELEMETRY_ENABLED;
  delete process.env.TELEMETRY_HOST;
});

afterEach(() => {
  rmSync(env.userData, { recursive: true, force: true });
});

function start(isPackaged: boolean) {
  env.isPackaged = isPackaged;
  const telemetry = service();
  telemetry.initialize();
  const config = JSON.parse(readFileSync(path.join(env.userData, 'telemetry.json'), 'utf-8'));
  return { telemetry, config };
}

describe('TelemetryService default', () => {
  it('turns a new config on for a packaged build', () => {
    const { telemetry, config } = start(true);
    expect(config.enabled).toBe(true);
    expect(telemetry.isEnabled()).toBe(true);
    expect(constructed).toHaveBeenCalledTimes(1);
  });

  it('leaves a new config off for a dev run, so it sends nothing', () => {
    const { telemetry, config } = start(false);
    expect(config.enabled).toBe(false);
    expect(telemetry.isEnabled()).toBe(false);
    expect(constructed).not.toHaveBeenCalled();
  });
});

describe('TelemetryService guards', () => {
  it('sends nothing from a dev run even when its config says enabled', () => {
    writeConfig(true);
    env.isPackaged = false;
    const telemetry = service();
    telemetry.initialize();
    expect(telemetry.isEnabled()).toBe(false);
    expect(telemetry.capture('task_deleted')).toBe(false);
    expect(constructed).not.toHaveBeenCalled();
  });

  it('sends from a dev run only to the host TELEMETRY_HOST names, and nothing without one', () => {
    writeConfig(true);
    env.isPackaged = false;
    process.env.TELEMETRY_ENABLED = 'true';
    const unnamed = service();
    unnamed.initialize();
    unnamed.setEnabled(true);
    expect(unnamed.captureException(new Error('x'), { source: 'ipc' })).toBe(false);
    expect(constructed).not.toHaveBeenCalled();

    process.env.TELEMETRY_HOST = 'http://127.0.0.1:9';
    const named = service();
    named.initialize();
    expect(named.isEnabled()).toBe(true);
    expect(constructed.mock.calls).toEqual([['http://127.0.0.1:9']]);
  });

  it('sends from the packaged app to PostHog, whatever TELEMETRY_HOST says', () => {
    writeConfig(true);
    process.env.TELEMETRY_HOST = 'http://127.0.0.1:9';
    service().initialize();
    expect(constructed.mock.calls).toEqual([['https://eu.i.posthog.com']]);
  });

  it('honours the opt-out', () => {
    writeConfig(false);
    env.isPackaged = true;
    const telemetry = service();
    telemetry.initialize();
    expect(telemetry.capture('task_deleted')).toBe(false);
    expect(captured).not.toHaveBeenCalled();
  });
});

describe('TelemetryService properties', () => {
  function packaged() {
    writeConfig(true);
    env.isPackaged = true;
    const telemetry = service();
    telemetry.initialize();
    captured.mockClear();
    return telemetry;
  }
  const props = () =>
    (captured.mock.calls.at(-1)![0] as { properties: Record<string, unknown> }).properties;

  it('keeps the properties call sites send (they were dropped by the allowlist)', () => {
    const t = packaged();
    expect(
      t.capture('task_created', {
        kind: 'worktree-new-branch',
        source: 'ui',
        from_issue: false,
        unattended: false,
        under_main: false,
        copied_conversation: false,
      }),
    ).toBe(true);
    expect(props()).toMatchObject({ kind: 'worktree-new-branch', source: 'ui' });
  });

  /** The faults reported while `run` did what it does. */
  function faultsOf(run: () => void) {
    const faults: [string, Error & { code?: string }][] = [];
    setFaultSink((where, error) => faults.push([where, error as Error]));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    run();
    setFaultSink(null);
    const log = logged.mock.calls.flat().map(String).join(' ');
    logged.mockRestore();
    return { faults, log };
  }

  it.each([
    [
      'a value that is no member of its enum',
      {
        kind: 'canary',
        source: 'ui',
        from_issue: false,
        unattended: false,
        under_main: false,
        copied_conversation: false,
      },
    ],
    [
      'a property the event does not have',
      {
        kind: 'in-place-no-git',
        source: 'ui',
        from_issue: false,
        unattended: false,
        under_main: false,
        copied_conversation: false,
        canary: 1,
      },
    ],
    ['a property that is missing', { kind: 'in-place-no-git' }],
    [
      'an object for a value',
      {
        kind: { canary: 'canary' },
        source: 'ui',
        from_issue: false,
        unattended: false,
        under_main: false,
        copied_conversation: false,
      },
    ],
  ])('sends no event with %s, and reports it without the value', (_what, given) => {
    const t = packaged();
    const { faults, log } = faultsOf(() =>
      expect(t.capture('task_created', given as never)).toBe(false),
    );
    expect(captured).not.toHaveBeenCalled();
    expect(faults.map(([where, { code }]) => [where, code])).toEqual([
      ['telemetry.capture', 'task_created'],
    ]);
    expect(log).not.toContain('canary');
  });

  it('sends a name of the code only once the module that owns it has registered it', () => {
    const t = packaged();
    const called = (command: string) => t.capture('dashctl_called', { command, source: 'task' });
    expect(called('tasks.list')).toBe(true);
    faultsOf(() => expect(called('tasks.canary')).toBe(false));
  });

  it('takes no word in a version or an error code', () => {
    const t = packaged();
    const failed = (error_code: string, from_version: string) =>
      t.capture('app_update_failed', { stage: 'check', error_code, from_version });
    expect(failed('ERR_UPDATER_NO_CHECKSUM', '0.40.0-rc.2')).toBe(true);
    expect(failed('net::ERR_NAME_NOT_RESOLVED', '0.40.0')).toBe(true);
    expect(failed('unknown', '0.40.0')).toBe(true);
    faultsOf(() => {
      expect(failed('feature-acme-login', '0.40.0')).toBe(false);
      expect(failed('unknown', '1.0.0-acme_login.nicolai')).toBe(false);
    });
  });

  it("buckets the renderer's counts", () => {
    const t = packaged();
    t.capture('review_comments_offered', { count: 3 });
    expect(props()).toMatchObject({ count: '2_3' });
    t.capture('memory_warning_acted', { source: 'warning', task_count: 4 });
    expect(props()).toMatchObject({ source: 'warning', task_count: '4_5' });
  });
});

describe('app_started', () => {
  it('waits for the first window, with its boot time bucketed, once a run', () => {
    writeConfig(true);
    env.isPackaged = true;
    const telemetry = service();
    telemetry.initialize();
    const started = () =>
      captured.mock.calls.filter(([m]) => (m as { event: string }).event === 'app_started');
    expect(started()).toHaveLength(0);
    telemetry.captureStarted(1_400);
    telemetry.captureStarted(90_000);
    expect(started()).toHaveLength(1);
    expect(started()[0]![0]).toMatchObject({ properties: { boot_duration_bucket: '1s_2s' } });
  });
});

describe('an event sent once a day', () => {
  function run() {
    const telemetry = service();
    telemetry.initialize();
    return telemetry;
  }
  beforeEach(() => writeConfig(true));

  it('goes once per command and kind of failure, over a restart too, until the next day', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 0, 2, 12) });
    try {
      const failed = (telemetry: TelemetryService, command: string, status: 'usage' | 'refused') =>
        telemetry.capture('dashctl_failed', { command, status, source: 'task' });
      const first = run();
      expect(failed(first, 'tasks.list', 'usage')).toBe(true);
      expect(failed(first, 'tasks.list', 'usage')).toBe(false);
      expect(failed(first, 'tasks.list', 'refused')).toBe(true);
      expect(failed(first, 'unknown', 'usage')).toBe(true);
      expect(failed(run(), 'tasks.list', 'usage')).toBe(false);
      vi.setSystemTime(Date.UTC(2026, 0, 3, 0, 1));
      expect(failed(run(), 'tasks.list', 'usage')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('is kept on disk by names of the code alone', () => {
    const telemetry = run();
    telemetry.capture('dashctl_called', { command: 'tasks.list', source: 'task' });
    telemetry.capture('memory_opened', { surface: 'project' });
    expect(configOnDisk().sentToday).toEqual({
      date: new Date().toISOString().slice(0, 10),
      keys: ['daily_active_user', 'dashctl_called tasks.list task', 'memory_opened project'],
    });
  });

  it('is not taken for sent while telemetry is off', () => {
    const telemetry = run();
    telemetry.setEnabled(false);
    expect(telemetry.capture('memory_opened', { surface: 'task' })).toBe(false);
    telemetry.setEnabled(true);
    expect(telemetry.capture('memory_opened', { surface: 'task' })).toBe(true);
  });
});

describe('claude_contract_drift', () => {
  it('sends the shape of a drift, nothing else', () => {
    writeConfig(true);
    env.isPackaged = true;
    const telemetry = service();
    telemetry.initialize();
    captured.mockClear();
    const sent = telemetry.captureDrift({
      claudeVersion: '2.1.333',
      source: 'hook:Notification',
      kind: 'unknown-enum-value',
      path: 'notification_type',
      value: 'agent_waiting',
    });
    expect(sent).toBe(true);
    const msg = captured.mock.calls[0]![0] as {
      event: string;
      properties: Record<string, unknown>;
    };
    expect(msg.event).toBe('claude_contract_drift');
    expect(msg.properties).toMatchObject({
      claude_version: '2.1.333',
      source: 'hook:Notification',
      kind: 'unknown-enum-value',
      field_path: 'notification_type',
    });
    expect(JSON.stringify(msg)).not.toContain('agent_waiting');
  });

  it('sends no word of a memory file, which the person writes', () => {
    const telemetry = service();
    telemetry.initialize();
    captured.mockClear();
    const findings = checkMemoryFrontmatter({
      name: 'a',
      description: 'b',
      canary: 'canary',
      metadata: { type: 'canary-merger', canary: 'canary' },
    });
    for (const finding of findings) {
      telemetry.captureDrift({ ...finding, source: 'memory-file', claudeVersion: '2.1.0' });
    }
    const sent = captured.mock.calls.map(([m]) => m as { properties: Record<string, unknown> });
    expect(sent.map((m) => m.properties.field_path)).toEqual(['metadata.type']);
    expect(JSON.stringify(sent)).not.toContain('canary');
  });
});

describe('before_send', () => {
  const filter = beforeSend(APP_ROOT);
  const exception = (properties: Record<string, unknown>) =>
    filter({ event: '$exception', distinctId: 'x', properties });
  const report = (type: unknown, value: string, cause = 'cause EPERM') => ({
    source: 'ipc',
    channel: 'git:push',
    $exception_list: [
      { type, value },
      { type: 'Error', value: cause },
    ],
  });

  it('lets out an exception only as Dash builds one', () => {
    expect(exception(report('TypeError', 'ipc git:push'))).not.toBeNull();
    expect(exception({ $exception_list: [{ type: 'Error', value: 'canary' }] })).toBeNull();
    expect(exception(report('TypeError', 'canary'))).toBeNull();
    expect(exception(report('TypeError', 'ipc git:push', 'canary'))).toBeNull();
    expect(exception(report('the canary', 'ipc git:push'))).toBeNull();
    expect(exception(report({ canary: 1 }, 'ipc git:push'))).toBeNull();
  });

  it("lets out gh's version only as numbers, or unknown", () => {
    const versioned = (version: unknown) =>
      exception({ ...report('Error', 'ipc git:push'), gh_version: version });
    expect(versioned('2.106.0')!.properties).toMatchObject({ gh_version: '2.106.0' });
    expect(versioned('unknown')!.properties).toMatchObject({ gh_version: 'unknown' });
    expect(versioned('2.106.0 (canary)')).toBeNull();
    expect(versioned(['2.106.0'])).toBeNull();
  });

  it('lets out no event, and no property of one, that Dash does not name', () => {
    const event = (name: string) =>
      filter({
        event: name,
        distinctId: 'x',
        properties: { kind: 'k', mode: 'now', canary: 'canary' },
      });
    expect(event('task_created')!.properties).toEqual({ kind: 'k' });
    expect(event('$pageview')).toBeNull();
  });
});

describe('error tracking', () => {
  function packaged() {
    writeConfig(true);
    env.isPackaged = true;
    const telemetry = service();
    telemetry.initialize();
    return telemetry;
  }

  /** The error posthog-node was given last. */
  const given = () => exceptions.mock.calls.at(-1)![0] as Error;

  it('says where an error was caught and its code, where its message would be', () => {
    const telemetry = packaged();
    const refused = Object.assign(new Error("EPERM: open '/secret'"), { code: 'EPERM' });
    telemetry.captureException(refused, { source: 'hookServer.callback' });
    expect(given().message).toBe('hookServer.callback EPERM');
    telemetry.captureException(new TypeError('secret'), { source: 'ipc', channel: 'task:create' });
    expect(given()).toMatchObject({ name: 'TypeError', message: 'ipc task:create' });
    const [, distinctId, props] = exceptions.mock.lastCall!;
    expect(distinctId).toBe('test');
    expect(props).toMatchObject({ source: 'ipc', channel: 'task:create', app_version: '0.0.0' });
    telemetry.captureException(new Error('x'), { source: 'task secret plan' });
    expect(given().message).toBe('unnamed');
  });

  it('sends an error once an hour from one place, and one from another place too', () => {
    vi.useFakeTimers();
    try {
      const telemetry = packaged();
      const from = (line: number, source = 'ipc') => {
        const stack = `Error: x\n    at run (/app.asar/dist/main/main/git.js:${line}:2)`;
        return telemetry.captureException(Object.assign(new Error('x'), { stack }), { source });
      };
      expect([from(1), from(1), from(2), from(1, 'toast')]).toEqual([true, false, true, true]);
      vi.advanceTimersByTime(60 * 60_000);
      expect(from(1)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('tells two errors apart that share the frames of a dependency on top', () => {
    const telemetry = packaged();
    const from = (place: string) => {
      const at = (file: string) => `    at run (/app.asar/${file}:5:21)`;
      const stack = `Error: x\n${at('node_modules/better-sqlite3/lib/methods/wrappers.js')}`;
      const error = Object.assign(new Error('x'), { stack: `${stack}\n${at(place)}` });
      return telemetry.captureException(error, { source: 'control.capability' });
    };
    expect([from('dist/a.js'), from('dist/b.js'), from('dist/a.js')]).toEqual([true, true, false]);
  });

  it('tells two faults apart that one refusal wraps in one place', () => {
    const telemetry = packaged();
    const from = (cause: Error) => {
      const error = new ExpectedError('no', { cause });
      error.stack = 'Error: no\n    at write (/app.asar/dist/settings.js:5:21)';
      return telemetry.captureException(error, { source: 'ipc' });
    };
    const refused = () => Object.assign(new Error('x'), { code: 'EPERM', stack: 'Error: x' });
    expect([from(refused()), from(refused()), from(new TypeError('x'))]).toEqual([
      true,
      false,
      true,
    ]);
  });

  it("sends a call gh couldn't read once an hour, whatever gh's version", () => {
    const telemetry = packaged();
    const from = (ghVersion: string) => {
      const error = Object.assign(new Error('x'), { ghVersion, stack: 'Error: x' });
      return telemetry.captureException(error, { source: 'ipc' });
    };
    expect([from('2.40.1'), from('2.106.0')]).toEqual([true, false]);
  });

  it('sends a lost process once an hour per kind and reason', () => {
    const telemetry = packaged();
    const sent = [
      telemetry.captureProcessGone({ kind: 'gpu', reason: 'crashed' }),
      telemetry.captureProcessGone({ kind: 'gpu', reason: 'crashed' }),
      telemetry.captureProcessGone({ kind: 'gpu', reason: 'oom' }),
    ];
    expect(sent).toEqual([true, false, true]);
  });

  it('sends an uncaught error before the queue would', async () => {
    const requests = vi.fn(async () => new Response('{}'));
    const posthog = new PostHog('phc_test', {
      host: 'http://127.0.0.1:9',
      fetch: requests,
      flushAt: 100,
      flushInterval: 60_000,
      before_send: beforeSend(APP_ROOT),
    });
    constructed.mockReturnValueOnce(posthog);
    packaged().captureUncaught(new Error('x'), 'uncaughtException');
    await vi.waitFor(() => expect(requests).toHaveBeenCalled());
    await posthog.shutdown();
  });

  it('sends one error object once, however often it is reported', () => {
    const telemetry = packaged();
    const error = new Error('x');
    expect(telemetry.captureException(error, { source: 'db.write' })).toBe(true);
    expect(telemetry.captureException(error, { source: 'ipc' })).toBe(false);
  });

  it('keeps an hour of refused calls from using up the hour of errors', () => {
    const telemetry = packaged();
    for (let i = 0; i < 40; i++) telemetry.captureIpcFailure(`git:c${i}`, 'BUSY');
    expect(telemetry.captureException(new Error('x'), { source: 'ipc' })).toBe(true);
  });

  describe("through posthog-node's own parsing", () => {
    /** The `$exception` events a report becomes, as `before_send` lets them out. */
    async function sent(report: (telemetry: TelemetryService) => boolean) {
      let event: ReturnType<ReturnType<typeof beforeSend>> = null;
      const filter = beforeSend(APP_ROOT);
      const posthog = new PostHog('phc_test', {
        fetch: () => Promise.reject(new Error('tests send nothing')),
        before_send: (e) => {
          event = filter(e);
          return null;
        },
      });
      constructed.mockReturnValueOnce({
        ...client,
        captureException: posthog.captureException.bind(posthog),
      });
      expect(report(packaged())).toBe(true);
      await vi.waitFor(() => expect(event).not.toBeNull());
      await posthog.shutdown();
      return event!.properties as Record<string, unknown> & {
        $exception_list: {
          type: string;
          value: string;
          stacktrace: { frames: { filename: string; function: string; lineno: number }[] };
        }[];
      };
    }
    const reported = (error: unknown) =>
      sent((telemetry) => telemetry.captureException(error, { source: 'ipc' }));

    const DASH_FRAME =
      '    at checkout (/Applications/Dash.app/Contents/Resources/app.asar/dist/main/main/git.js:1:2)';
    /** `error` as thrown in the installed app. */
    const thrown = <E extends Error>(error: E) =>
      Object.assign(error, { stack: `Error: ${error.message}\n${DASH_FRAME}` });

    /** The person's own script, there for posthog-node to read. */
    const script = () => {
      const file = path.join(env.userData, 'canary-hook.js');
      writeFileSync(file, "const canaryKey = 1;\nthrow new Error('x');\n");
      return file;
    };

    /** Words of the person's, with lines in them that read as frames, of Dash's bundle too. */
    const words = () =>
      [
        "fatal: invalid reference: 'canary-plan'",
        'error: bad object at canary-plan',
        `    at canaryStep (${script()}:2:7)`,
        '    at canaryStep (/x/app.asar/dist/main/canary.js:2:7)',
        '    at CanaryWatcher.emit (node:events:518:28)',
      ].join('\n');

    /** An error with the canary everywhere one can hold text. */
    const canary = (cause?: Error) =>
      Object.assign(thrown(new Error(words())), {
        name: 'the canary name',
        code: 'the canary code',
        cmd: 'gh pr list --head canary',
        stderr: words(),
        path: '/canary',
        canary: 'canary',
        cause,
      });

    it('sends none of the words in an error, its causes or its properties', async () => {
      const event = await reported(canary(canary(canary())));
      expect(JSON.stringify(event)).not.toMatch(/canary/i);
      expect(event.$exception_list.map(({ type, value }) => [type, value])).toEqual([
        ['Error', 'ipc'],
        ['Error', 'cause'],
        ['Error', 'cause'],
      ]);
      for (const { stacktrace } of event.$exception_list) {
        expect(stacktrace.frames.map((f) => f.filename)).toEqual(['app:/dist/main/main/git.js']);
      }
    });

    it("sends none of the words in a renderer's error", async () => {
      const parts = errorParts(canary(canary()));
      expect(JSON.stringify(parts)).not.toMatch(/canary/i);
      const event = await sent((t) => t.captureReport(parts, { source: 'renderer:toast' }));
      expect(JSON.stringify(event)).not.toMatch(/canary/i);
      expect(event.$exception_list[0]!.value).toBe('renderer:toast');
    });

    it('sends nothing of a message cut short after its stack was made', async () => {
      const error = new Error(
        'hook failed\n    at canaryStep (/x/app.asar/dist/canary.js:1:1)\nend',
      );
      error.stack = `Error: ${error.message}\n${DASH_FRAME}`;
      error.message = 'hook failed';
      expect(JSON.stringify(await reported(error))).not.toMatch(/canary/i);
      error.message = 'hook';
      expect(errorParts(error).frames).toEqual([]);
    });

    it('sends no key a function was called by, and no class that is not a word', async () => {
      const error = new Error('x');
      error.stack = `Error: x\n${DASH_FRAME.replace('checkout', 'Object.run [as canary plan]')}`;
      Object.assign(error, { name: { toString: () => 'Ok', canary: 'canary' } });
      const event = await reported(error);
      expect(JSON.stringify(event)).not.toMatch(/canary/i);
      expect(event.$exception_list[0]!.type).toBe('Error');
      expect(event.$exception_list[0]!.stacktrace.frames[0]!.function).toBe('Object.run');
    });

    it("sends no stack it can't tell the message from", async () => {
      const error = canary();
      error.message = 'reworded';
      const event = await reported(error);
      expect(JSON.stringify(event)).not.toMatch(/canary/i);
      expect(event.$exception_list[0]!.stacktrace?.frames ?? []).toEqual([]);
    });

    it('sends the properties Dash names, and none posthog-node adds', async () => {
      vi.stubEnv('POSTHOG_RELEASE_ID', 'canary');
      const event = await reported(Object.assign(new Error('x'), { code: 'EPERM' }));
      vi.unstubAllEnvs();
      expect(Object.keys(event).sort()).toEqual([
        '$exception_level',
        '$exception_list',
        'app_version',
        'arch',
        'claude_version',
        'error_code',
        'is_dev',
        'platform',
        'source',
      ]);
    });

    it("sends the version of a gh that couldn't read a call, and nothing else as one", async () => {
      const refused = (ghVersion: string) =>
        new ExpectedError('no', { cause: Object.assign(new Error('x'), { ghVersion }) });
      expect(await reported(refused('2.106.0'))).toMatchObject({ gh_version: '2.106.0' });
      expect(await reported(refused('2.106.0 canary'))).not.toHaveProperty('gh_version');
    });

    it("keeps a dev checkout's own frames, and none from beside or inside it", async () => {
      const error = new Error('boom');
      const frame = (...file: string[]) => `    at run (${path.join(APP_ROOT, ...file)}:1:2)`;
      error.stack = [
        'Error: boom',
        frame('dist', 'main', 'main', 'git.js'),
        frame('node_modules', 'zod', 'index.js'),
        frame('..', 'dash-canary', 'dist', 'main', 'x.js'),
        frame('..', 'canary', 'x.js'),
        frame('.claude', 'worktrees', 'canary', 'dist', 'x.js'),
        `    at canaryStep (${script()}:2:7)`,
      ].join('\n');
      const event = await reported(error);
      expect(event.$exception_list[0]!.stacktrace.frames.map((f) => f.filename)).toEqual([
        'app:/node_modules/zod/index.js',
        'app:/dist/main/main/git.js',
      ]);
      expect(JSON.stringify(event)).not.toMatch(/canary/i);
    });

    describe('in an app started from the desktop', () => {
      const { argv } = process;
      beforeEach(() => {
        // As launchd and a desktop entry start it: at the root, with no script argument.
        vi.spyOn(process, 'cwd').mockReturnValue('/');
        process.argv = [process.execPath];
      });
      afterEach(() => {
        vi.mocked(process.cwd).mockRestore();
        process.argv = argv;
      });

      it.each([
        ['macOS', '/Users/bob/Secret Apps/Dash.app/Contents/Resources'],
        ['macOS, with a parenthesis', '/Secret Apps (old)/Dash.app/Contents/Resources'],
        ['Linux', '/opt/Secret Apps/dash/resources'],
      ])('says nothing of where Dash is installed: %s', async (_os, resources) => {
        const error = new Error('boom');
        const file = `${resources}/app.asar/dist/main/main/git.js`;
        error.stack = [
          'Error: boom',
          `    at checkout (${file}:1:2)`,
          `    at ${file}:3:4`,
          `    at async file://${encodeURI(file)}:5:6`,
          '    at SecretWatcher (/srv/Secret Plan/x.js:1:2)',
          '    at emit (node:events:518:28)',
        ].join('\n');
        const { $exception_list: list } = await reported(error);
        expect(JSON.stringify(list)).not.toMatch(/ecret|bob|resources/i);
        expect(
          list[0]!.stacktrace.frames.map(({ filename, lineno }) => `${filename}:${lineno}`),
        ).toEqual([
          'node:events:518',
          'app:/dist/main/main/git.js:5',
          'app:/dist/main/main/git.js:3',
          'app:/dist/main/main/git.js:1',
        ]);
      });
    });
  });

  // In the shape posthog-node gives them on Windows, as its modifiers follow the platform's `path`.
  it.each([
    [
      'on the drive Dash runs from',
      'Program Files (x86)/Dash/resources/app.asar/dist/main/main/git.js',
      'rogram Files (x86).Dash.resources.app.asar.dist.main.main:git',
    ],
    [
      'on another drive',
      'D:/Secret Apps/Dash/resources/app.asar/dist/main/main/git.js',
      'ecret Apps.Dash.resources.app.asar.dist.main.main:git',
    ],
    [
      'read from its last parenthesis',
      'old)\\Secret Dash\\resources\\app.asar\\dist\\main\\main\\git.js',
      'git',
    ],
  ])('rebuilds a Windows frame %s', (_where, filename, module) => {
    const frame = {
      platform: 'node:javascript',
      filename,
      module,
      function: 'C:\\Acme Corp',
      lineno: 1,
      colno: 2,
      in_app: true,
      abs_path: 'C:\\Secret Apps\\Dash',
      context_line: 'await git(cwd, args);',
    };
    const event = beforeSend(APP_ROOT)({
      event: '$exception',
      distinctId: 'x',
      properties: {
        source: 'ipc',
        $exception_list: [
          { type: 'Error', value: 'ipc', stacktrace: { type: 'raw', frames: [frame] } },
        ],
      },
    });
    expect(event!.properties!.$exception_list[0].stacktrace).toEqual({
      type: 'raw',
      frames: [
        {
          platform: 'node:javascript',
          filename: 'app:/dist/main/main/git.js',
          function: '?',
          lineno: 1,
          colno: 2,
          in_app: true,
          context_line: 'await git(cwd, args);',
        },
      ],
    });
  });

  describe('what PostHog finds the source map of a frame by', () => {
    const DEBUG_ID = '9a3f7c10-52be-4d1e-8b06-3f1c2d4e5a6b';

    /** The `chunk_id` sent for a frame in `file` of an app whose script ends with `lastLine`. */
    function chunkIdSent(lastLine: string, file = 'dist/renderer/assets/index-Ab_1.js') {
      const written = path.join(env.userData, 'dist/renderer/assets/index-Ab_1.js');
      mkdirSync(path.dirname(written), { recursive: true });
      writeFileSync(written, `const a=1;\n${lastLine}`);
      const frame = { filename: `/x/app.asar/${file}`, function: 'a', lineno: 1, colno: 7 };
      const event = beforeSend(env.userData)({
        event: '$exception',
        distinctId: 'x',
        properties: {
          source: 'ipc',
          $exception_list: [
            { type: 'Error', value: 'ipc', stacktrace: { type: 'raw', frames: [frame] } },
          ],
        },
      });
      const [sent] = event!.properties!.$exception_list[0].stacktrace.frames;
      expect(sent).toMatchObject({ filename: `app:/${file}`, lineno: 1, colno: 7 });
      return sent.chunk_id;
    }

    it("is the debug id in the renderer's script", () => {
      expect(chunkIdSent(`//# debugId=${DEBUG_ID}`)).toBe(DEBUG_ID);
    });

    it.each([
      ['a script without one', 'a();'],
      ['one of another shape', '//# debugId=/Users/me/secret'],
    ])('is left out for %s', (_what, lastLine) => {
      expect(chunkIdSent(lastLine)).toBeUndefined();
    });

    it.each([
      ['a script the app does not have', 'dist/renderer/assets/gone-Ab_1.js'],
      ["a file of main's", 'dist/main/main/git.js'],
    ])('is left out for %s', (_what, file) => {
      expect(chunkIdSent(`//# debugId=${DEBUG_ID}`, file)).toBeUndefined();
    });
  });

  it('sends none of what a newer posthog-node may add to how an error was caught', () => {
    const mechanism = { type: 'generic', handled: true, synthetic: false };
    const event = beforeSend(APP_ROOT)({
      event: '$exception',
      distinctId: 'x',
      properties: {
        source: 'ipc',
        $exception_list: [
          { type: 'Error', value: 'ipc', mechanism: { ...mechanism, data: { cwd: '/Users/me' } } },
        ],
      },
    });
    expect(event!.properties!.$exception_list[0].mechanism).toEqual(mechanism);
  });

  it('counts an IPC failure by channel and code only', () => {
    const telemetry = packaged();
    captured.mockClear();
    expect(telemetry.captureIpcFailure('git:push', 'UNKNOWN')).toBe(true);
    const msg = captured.mock.calls[0]![0] as {
      event: string;
      properties: Record<string, unknown>;
    };
    expect(msg.event).toBe('ipc_failed');
    expect(msg.properties).toMatchObject({ channel: 'git:push', error_code: 'UNKNOWN' });
  });
});

describe('app_update_installed', () => {
  it('fires on the first launch of a new version, once', async () => {
    writeFileSync(
      path.join(env.userData, 'telemetry.json'),
      JSON.stringify({
        instanceId: 'test',
        enabled: true,
        lastVersion: '0.0.0-beta.1',
      }),
    );
    env.isPackaged = true;
    const first = service();
    first.initialize();
    const installs = () =>
      captured.mock.calls
        .map((c) => c[0] as { event: string; properties: Record<string, unknown> })
        .filter((m) => m.event === 'app_update_installed');
    expect(installs().map((m) => m.properties)).toEqual([
      expect.objectContaining({ from_version: '0.0.0-beta.1', to_version: '0.0.0' }),
    ]);
    await first.shutdown();
    service().initialize();
    expect(installs()).toHaveLength(1);
  });
});

describe('how the last run ended', () => {
  /** What a launch says of the run before it. */
  const launch = () => {
    captured.mockClear();
    const telemetry = service();
    telemetry.initialize();
    const said = captured.mock.calls
      .map(([m]) => m as { event: string; properties: Record<string, unknown> })
      .find((m) => m.event === 'app_ended_uncleanly');
    return { telemetry, said: said && said.properties };
  };

  it('is said by the next launch, once, unless its quit ended', async () => {
    writeConfig(true);
    expect(launch().said).toBeUndefined();
    // The run above never quit.
    const second = launch();
    expect(second.said).toMatchObject({ phase: 'running', from_version: '0.0.0' });
    second.telemetry.noteQuitting();
    const third = launch();
    expect(third.said).toMatchObject({ phase: 'quitting' });
    third.telemetry.noteQuitting();
    await third.telemetry.shutdown();
    expect(launch().said).toBeUndefined();
  });

  it('is kept while telemetry is off, and not said', async () => {
    writeConfig(false);
    launch();
    const { telemetry, said } = launch();
    expect(said).toBeUndefined();
    await telemetry.shutdown();
    expect(configOnDisk().run).toBe('clean');
  });
});

describe('daily usage', () => {
  it('says the day of a daily-active, and nothing of where the person is', () => {
    start(true);
    const { properties } = sent('daily_active_user')[0]!;
    expect(properties).toHaveProperty('date');
    expect(properties).not.toHaveProperty('timezone');
  });

  const sent = (event: string) =>
    captured.mock.calls
      .map((c) => c[0] as { event: string; properties: Record<string, unknown> })
      .filter((m) => m.event === event);

  it("sends the last closed day's active minutes with the first daily-active of a day, read from disk", () => {
    writeFileSync(
      path.join(env.userData, 'telemetry.json'),
      JSON.stringify({
        instanceId: 'test',
        enabled: true,
        // Left by a run that crashed: no clean quit, the minutes still count.
        usage: { current: { date: '2026-01-01', activeMinutes: 75, peakBusy: 3 }, finished: null },
      }),
    );
    env.isPackaged = true;
    const telemetry = service();
    telemetry.initialize();
    expect(sent('daily_active_user')[0]!.properties).toMatchObject({
      active_minutes_bucket: '1h_2h',
    });
  });

  it('sends one usage snapshot a day, with bucketed counts and the closed day’s peak', () => {
    vi.useFakeTimers();
    // Local noon the day after the seeded one: the 65 minutes advanced below
    // never cross midnight, whenever the suite runs.
    vi.setSystemTime(new Date(2026, 0, 2, 12, 0, 0));
    try {
      writeFileSync(
        path.join(env.userData, 'telemetry.json'),
        JSON.stringify({
          instanceId: 'test',
          enabled: true,
          usage: { current: { date: '2026-01-01', activeMinutes: 5, peakBusy: 4 }, finished: null },
        }),
      );
      env.isPackaged = true;
      const telemetry = service();
      telemetry.initialize();
      telemetry.noteSessions({ live: 7, busy: 2 });
      telemetry.setUsageSource({
        counts: () => ({ projects: 3, openTasks: 12, accounts: 1 }),
        isForeground: () => false,
      });
      expect(sent('usage_snapshot')).toEqual([]);
      vi.advanceTimersByTime(5 * 60_000);
      expect(sent('usage_snapshot').map((m) => m.properties)).toEqual([
        expect.objectContaining({
          project_count: '2_3',
          open_task_count: '11_20',
          live_session_count: '6_10',
          peak_busy_sessions: '4_5',
        }),
      ]);
      vi.advanceTimersByTime(60 * 60_000);
      expect(sent('usage_snapshot')).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

const configOnDisk = () =>
  JSON.parse(readFileSync(path.join(env.userData, 'telemetry.json'), 'utf-8')) as Record<
    string,
    unknown
  >;
const events = () => captured.mock.calls.map((c) => (c[0] as { event: string }).event);

describe('opting in and out', () => {
  it('starts the client when turned on, and shuts it when turned off', () => {
    writeConfig(false);
    env.isPackaged = true;
    const telemetry = service();
    telemetry.initialize();
    expect(constructed).not.toHaveBeenCalled();

    telemetry.setEnabled(true);
    expect(configOnDisk().enabled).toBe(true);
    expect(constructed).toHaveBeenCalledTimes(1);
    expect(telemetry.capture('task_deleted')).toBe(true);

    telemetry.setEnabled(false);
    expect(configOnDisk().enabled).toBe(false);
    expect(shutdowns).toHaveBeenCalledTimes(1);
    expect(telemetry.capture('task_deleted')).toBe(false);
  });

  it('turned on mid-run, sends the daily-active and starts the daily and active-minute timers', () => {
    vi.useFakeTimers();
    try {
      writeConfig(false);
      const telemetry = service();
      telemetry.initialize();
      expect(vi.getTimerCount()).toBe(0);

      telemetry.setEnabled(true);
      expect(events()).toEqual(['daily_active_user']);
      expect(vi.getTimerCount()).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('turned off mid-run, stops the timers and counts no more active minutes', () => {
    vi.useFakeTimers();
    try {
      writeConfig(true);
      const telemetry = service();
      telemetry.initialize();
      telemetry.setEnabled(false);
      telemetry.setUsageSource({
        counts: () => ({ projects: 0, openTasks: 0, accounts: 1 }),
        isForeground: () => true,
      });
      expect(vi.getTimerCount()).toBe(0);
      vi.advanceTimersByTime(3 * 60_000);
      expect(configOnDisk().usage).toMatchObject({ current: { activeMinutes: 0 } });
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps one set of timers however often it is toggled', () => {
    vi.useFakeTimers();
    try {
      writeConfig(false);
      const telemetry = service();
      telemetry.initialize();
      telemetry.setEnabled(true);
      telemetry.setEnabled(true);
      telemetry.setEnabled(false);
      telemetry.setEnabled(true);
      expect(vi.getTimerCount()).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('saves the choice in a dev run but starts no client there', () => {
    writeConfig(false);
    env.isPackaged = false;
    const telemetry = service();
    telemetry.initialize();
    telemetry.setEnabled(true);
    expect(configOnDisk().enabled).toBe(true);
    expect(constructed).not.toHaveBeenCalled();
  });

  it('saves the choice before initialize, reading the config first', () => {
    writeConfig(true);
    env.isPackaged = true;
    const telemetry = service();
    telemetry.setEnabled(false);
    expect(configOnDisk()).toMatchObject({ instanceId: 'test', enabled: false });
  });
});

describe('getStatus', () => {
  it('reports the saved choice, the env opt-out and a real-data run', () => {
    const telemetry = service();
    expect(telemetry.getStatus()).toEqual({
      enabled: true,
      envDisabled: false,
      realData: false,
    });
    writeConfig(false);
    env.isPackaged = true;
    telemetry.initialize();
    process.env.TELEMETRY_ENABLED = 'false';
    env.realData = 'on';
    expect(telemetry.getStatus()).toEqual({
      enabled: false,
      envDisabled: true,
      realData: true,
    });
  });
});

describe('opt-outs that win', () => {
  it('TELEMETRY_ENABLED=false keeps a packaged run silent', () => {
    writeConfig(true);
    env.isPackaged = true;
    process.env.TELEMETRY_ENABLED = 'false';
    const telemetry = service();
    telemetry.initialize();
    expect(telemetry.isEnabled()).toBe(false);
    expect(constructed).not.toHaveBeenCalled();
  });

  it("a real-data run sends nothing and leaves the installed app's config alone", () => {
    writeFileSync(
      path.join(env.userData, 'telemetry.json'),
      JSON.stringify({ instanceId: 'test', enabled: true, lastVersion: 'x' }),
    );
    env.isPackaged = true;
    env.realData = 'on';
    const telemetry = service();
    telemetry.initialize();
    expect(telemetry.isEnabled()).toBe(false);
    expect(constructed).not.toHaveBeenCalled();
    expect(configOnDisk().lastVersion).toBe('x');
  });
});

describe('shutdown', () => {
  it('sends the session and the close, stops both timers and flushes the client', async () => {
    vi.useFakeTimers();
    try {
      writeConfig(true);
      env.isPackaged = true;
      const telemetry = service();
      telemetry.initialize();
      expect(vi.getTimerCount()).toBe(2);
      vi.advanceTimersByTime(90_000);
      captured.mockClear();

      await telemetry.shutdown();
      expect(events()).toEqual(['app_session', 'app_closed']);
      expect(captured.mock.calls[0]![0]).toMatchObject({
        properties: { session_duration_ms: 90_000 },
      });
      expect(vi.getTimerCount()).toBe(0);
      expect(shutdowns).toHaveBeenCalledWith(3_000);
      expect(telemetry.capture('task_deleted')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('sends the length of a run of weeks in full, and zero for a clock set back', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      writeConfig(true);
      const weeks = 21 * 24 * 60 * 60_000;
      const lengths = [];
      for (const passed of [weeks, -60_000]) {
        const telemetry = service();
        telemetry.initialize();
        vi.setSystemTime(Date.now() + passed);
        captured.mockClear();
        await telemetry.shutdown();
        lengths.push(captured.mock.calls[0]![0].properties.session_duration_ms);
      }
      expect(lengths).toEqual([weeks, 0]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does nothing before initialize', async () => {
    const telemetry = service();
    await telemetry.shutdown();
    expect(captured).not.toHaveBeenCalled();
    expect(shutdowns).not.toHaveBeenCalled();
  });
});

describe('active minutes', () => {
  it('counts a minute per tick while a window has focus, saved to disk', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(Date.UTC(2026, 0, 2, 12, 0, 0)));
    try {
      writeConfig(true);
      env.isPackaged = true;
      const telemetry = service();
      telemetry.initialize();
      let focused = true;
      telemetry.setUsageSource({
        counts: () => ({ projects: 0, openTasks: 0, accounts: 1 }),
        isForeground: () => focused,
      });
      vi.advanceTimersByTime(2 * 60_000);
      focused = false;
      vi.advanceTimersByTime(3 * 60_000);
      expect(configOnDisk().usage).toMatchObject({
        current: { date: '2026-01-02', activeMinutes: 2 },
      });
      await telemetry.shutdown();
    } finally {
      vi.useRealTimers();
    }
  });

  it('sends the next daily-active once the hourly check sees a new UTC day', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(Date.UTC(2026, 0, 2, 23, 30, 0)));
    try {
      writeConfig(true);
      env.isPackaged = true;
      const telemetry = service();
      telemetry.initialize();
      vi.advanceTimersByTime(60 * 60_000);
      const dates = captured.mock.calls
        .map((c) => c[0] as { event: string; properties: { date?: string } })
        .filter((m) => m.event === 'daily_active_user')
        .map((m) => m.properties.date);
      expect(dates).toEqual(['2026-01-02', '2026-01-03']);
      await telemetry.shutdown();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('noteSessions', () => {
  it('does nothing before initialize', () => {
    const telemetry = service();
    telemetry.noteSessions({ live: 7, busy: 9 });
    expect(() => readFileSync(path.join(env.userData, 'telemetry.json'))).toThrow();
  });

  it('does nothing while telemetry is off', () => {
    writeConfig(false);
    env.isPackaged = true;
    const telemetry = service();
    telemetry.initialize();
    telemetry.noteSessions({ live: 7, busy: 9 });
    expect(configOnDisk()).not.toHaveProperty('usage');
  });

  it("saves a new peak of busy sessions for the day's report", async () => {
    writeConfig(true);
    env.isPackaged = true;
    const telemetry = service();
    telemetry.initialize();
    telemetry.noteSessions({ live: 4, busy: 3 });
    telemetry.noteSessions({ live: 4, busy: 2 });
    expect(configOnDisk().usage).toMatchObject({ current: { peakBusy: 3 } });
    await telemetry.shutdown();
  });
});

function writeConfig(enabled: boolean) {
  writeFileSync(
    path.join(env.userData, 'telemetry.json'),
    JSON.stringify({ instanceId: 'test', enabled, lastActiveDate: null }),
  );
}
