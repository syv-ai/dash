import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import os from 'os';
import path from 'path';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';

// A new telemetry.json is written under userData, enabled only when packaged.
const app = { isPackaged: true, getPath: () => userData, getVersion: () => '0.0.0' };
let userData: string;
vi.mock('electron', () => ({ default: {}, app }));
const constructed = vi.fn();
const captured = vi.fn();
const exceptions = vi.fn();
const shutdowns = vi.fn();
vi.mock('posthog-node', () => ({
  PostHog: class {
    constructor() {
      constructed();
    }
    capture(msg: unknown) {
      captured(msg);
    }
    captureException(...args: unknown[]) {
      exceptions(...args);
    }
    async shutdown(timeoutMs?: number) {
      shutdowns(timeoutMs);
    }
  },
}));
let realDataMode = 'off';
vi.mock('@main/utils/realData', () => ({ realData: () => realDataMode }));

beforeEach(() => {
  userData = mkdtempSync(path.join(os.tmpdir(), 'dash-telemetry-test-'));
  constructed.mockClear();
  captured.mockClear();
  exceptions.mockClear();
  shutdowns.mockClear();
  realDataMode = 'off';
  delete process.env.TELEMETRY_ENABLED;
  vi.resetModules();
});

afterEach(() => {
  rmSync(userData, { recursive: true, force: true });
});

async function start(isPackaged: boolean) {
  app.isPackaged = isPackaged;
  const { TelemetryService } = await import('../TelemetryService');
  TelemetryService.initialize();
  const config = JSON.parse(readFileSync(path.join(userData, 'telemetry.json'), 'utf-8'));
  return { TelemetryService, config };
}

describe('TelemetryService default', () => {
  it('turns a new config on for a packaged build', async () => {
    const { TelemetryService, config } = await start(true);
    expect(config.enabled).toBe(true);
    expect(TelemetryService.isEnabled()).toBe(true);
    expect(constructed).toHaveBeenCalledTimes(1);
  });

  it('leaves a new config off for a dev run, so it sends nothing', async () => {
    const { TelemetryService, config } = await start(false);
    expect(config.enabled).toBe(false);
    expect(TelemetryService.isEnabled()).toBe(false);
    expect(constructed).not.toHaveBeenCalled();
  });
});

describe('TelemetryService guards', () => {
  it('sends nothing from a dev run even when its config says enabled', async () => {
    writeConfig(true);
    app.isPackaged = false;
    const { TelemetryService } = await import('../TelemetryService');
    TelemetryService.initialize();
    expect(TelemetryService.isEnabled()).toBe(false);
    expect(TelemetryService.capture('task_created')).toBe(false);
    expect(constructed).not.toHaveBeenCalled();
  });

  it('sends from a dev run only when TELEMETRY_ENABLED=true asks for it', async () => {
    writeConfig(true);
    app.isPackaged = false;
    process.env.TELEMETRY_ENABLED = 'true';
    const { TelemetryService } = await import('../TelemetryService');
    TelemetryService.initialize();
    expect(TelemetryService.isEnabled()).toBe(true);
  });

  it('honours the opt-out', async () => {
    writeConfig(false);
    app.isPackaged = true;
    const { TelemetryService } = await import('../TelemetryService');
    TelemetryService.initialize();
    expect(TelemetryService.capture('task_created')).toBe(false);
    expect(captured).not.toHaveBeenCalled();
  });
});

describe('TelemetryService properties', () => {
  async function packaged() {
    writeConfig(true);
    app.isPackaged = true;
    const { TelemetryService } = await import('../TelemetryService');
    TelemetryService.initialize();
    captured.mockClear();
    return TelemetryService;
  }
  const props = () =>
    (captured.mock.calls.at(-1)![0] as { properties: Record<string, unknown> }).properties;

  it('keeps the properties call sites send (they were dropped by the allowlist)', async () => {
    const t = await packaged();
    expect(t.capture('task_created', { kind: 'worktree-new-branch', source: 'ui' })).toBe(true);
    expect(props()).toMatchObject({ kind: 'worktree-new-branch', source: 'ui' });
  });

  it('keeps the memory metric the memory warning reports', async () => {
    const t = await packaged();
    t.capture('memory_warning_shown', { reason: 'threshold', memory_metric: 'footprint' });
    expect(props()).toMatchObject({ reason: 'threshold', memory_metric: 'footprint' });
  });

  it('drops the old free-text exception properties from plain capture', async () => {
    const t = await packaged();
    t.capture('task_created', { $exception_message: 'x', error_message: 'y' });
    expect(props()).not.toHaveProperty('$exception_message');
    expect(props()).not.toHaveProperty('error_message');
  });
});

describe('renderer events', () => {
  const BASE = ['app_version', 'platform', 'arch', 'is_dev', 'claude_version'];

  /** What main sends for `event` as the renderer gave it, or null when it sends nothing. */
  async function fromRenderer(event: string, properties?: Record<string, unknown>) {
    writeConfig(true);
    app.isPackaged = true;
    const { TelemetryService } = await import('../TelemetryService');
    const { rendererEvent } = await import('../rendererEvents');
    TelemetryService.initialize();
    captured.mockClear();
    const allowed = rendererEvent(event, properties);
    if (allowed) TelemetryService.capture(allowed.event, allowed.properties);
    const sent = captured.mock.calls.at(-1)?.[0] as
      | { event: string; properties: Record<string, unknown> }
      | undefined;
    if (!sent) return null;
    const own = Object.fromEntries(
      Object.entries(sent.properties).filter(([key]) => !BASE.includes(key)),
    );
    return { event: sent.event, properties: own };
  }

  it.each([
    ['review_comments_offered', { count: 3 }, { count: '2_3' }],
    ['review_comments_sent', { count: 1 }, { count: '1' }],
    [
      'memory_warning_acted',
      { source: 'health_row', task_count: 1 },
      { source: 'health_row', task_count: '1' },
    ],
    [
      'memory_warning_acted',
      { source: 'warning', task_count: 4 },
      { source: 'warning', task_count: '4_5' },
    ],
  ])('sends %s with exactly its own properties, counts bucketed', async (event, given, sent) => {
    expect(await fromRenderer(event, given)).toEqual({ event, properties: sent });
  });

  it('strips a property the event does not list, a comment body among them', async () => {
    const sent = await fromRenderer('review_comments_offered', {
      count: 2,
      body: 'Please rename fooBar in src/secret/plan.ts',
      author: 'octocat',
      pr: 42,
      channel: 'ipc:smuggled',
    });
    expect(sent).toEqual({ event: 'review_comments_offered', properties: { count: '2_3' } });
  });

  it('drops an event whose value is off its schema, so no renderer string gets through', async () => {
    expect(await fromRenderer('review_comments_sent', { count: 'Fix the login bug' })).toBeNull();
    expect(
      await fromRenderer('memory_warning_acted', { source: 'my-task', task_count: 1 }),
    ).toBeNull();
    expect(
      await fromRenderer('pr_opened', { provider: 'https://github.com/acme/app/pull/7' }),
    ).toBeNull();
  });

  it('drops an event the renderer may not send', async () => {
    expect(await fromRenderer('git_host_abandoned')).toBeNull();
    expect(await fromRenderer('__proto__')).toBeNull();
  });
});

describe('app_started', () => {
  it('waits for the first window, with its boot time bucketed, once a run', async () => {
    writeConfig(true);
    app.isPackaged = true;
    const { TelemetryService } = await import('../TelemetryService');
    TelemetryService.initialize();
    const started = () =>
      captured.mock.calls.filter(([m]) => (m as { event: string }).event === 'app_started');
    expect(started()).toHaveLength(0);
    TelemetryService.captureStarted(1_400);
    TelemetryService.captureStarted(90_000);
    expect(started()).toHaveLength(1);
    expect(started()[0]![0]).toMatchObject({ properties: { boot_duration_bucket: '1s_2s' } });
  });
});

describe('captureDaily', () => {
  it('sends an event once a day per key', async () => {
    writeConfig(true);
    app.isPackaged = true;
    const { TelemetryService } = await import('../TelemetryService');
    TelemetryService.initialize();
    const props = { command: 'tasks.list', source: 'task' };
    expect(TelemetryService.captureDaily('a', 'dashctl_called', props)).toBe(true);
    expect(TelemetryService.captureDaily('a', 'dashctl_called', props)).toBe(false);
    expect(TelemetryService.captureDaily('b', 'dashctl_called', props)).toBe(true);
  });
});

describe('claude_contract_drift', () => {
  it('sends the shape of a drift, nothing else', async () => {
    writeConfig(true);
    app.isPackaged = true;
    const { TelemetryService } = await import('../TelemetryService');
    TelemetryService.initialize();
    captured.mockClear();
    const sent = TelemetryService.captureDrift({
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
      enum_value: 'agent_waiting',
    });
  });
});

describe('error tracking', () => {
  async function packaged() {
    writeConfig(true);
    app.isPackaged = true;
    const mod = await import('../TelemetryService');
    mod.TelemetryService.initialize();
    return mod;
  }

  it('reports an exception once a minute per error, with its source', async () => {
    const { TelemetryService } = await packaged();
    const err = new Error('boom');
    expect(TelemetryService.captureException(err, { source: 'ipc', channel: 'git:push' })).toBe(
      true,
    );
    expect(TelemetryService.captureException(err, { source: 'ipc', channel: 'git:push' })).toBe(
      false,
    );
    expect(exceptions).toHaveBeenCalledTimes(1);
    const [sentErr, distinctId, props] = exceptions.mock.calls[0]!;
    expect(sentErr).toBe(err);
    expect(distinctId).toBe('test');
    expect(props).toMatchObject({ source: 'ipc', channel: 'git:push', app_version: '0.0.0' });
  });

  it('scrubs every string of an $exception event before it is sent', async () => {
    const { scrubExceptionEvent } = await packaged();
    const home = os.homedir();
    const event = scrubExceptionEvent({
      event: '$exception',
      distinctId: 'x',
      properties: {
        $exception_list: [
          {
            value: `ENOENT: open '${home}/repos/secret/a.md'`,
            stacktrace: {
              frames: [{ filename: `${home}/repos/dash/x.js`, abs_path: `${home}/x.js` }],
            },
          },
        ],
      },
    });
    expect(JSON.stringify(event)).not.toContain(home);
    expect(JSON.stringify(event)).toContain("ENOENT: open '<path>'");
  });

  it('counts an IPC failure by channel and code only', async () => {
    const { TelemetryService } = await packaged();
    captured.mockClear();
    expect(TelemetryService.captureIpcFailure('git:push', 'UNKNOWN')).toBe(true);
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
      path.join(userData, 'telemetry.json'),
      JSON.stringify({
        instanceId: 'test',
        enabled: true,
        lastActiveDate: null,
        lastVersion: '0.0.0-old',
      }),
    );
    app.isPackaged = true;
    let { TelemetryService } = await import('../TelemetryService');
    TelemetryService.initialize();
    const installs = () =>
      captured.mock.calls
        .map((c) => c[0] as { event: string; properties: Record<string, unknown> })
        .filter((m) => m.event === 'app_update_installed');
    expect(installs().map((m) => m.properties)).toEqual([
      expect.objectContaining({ from_version: '0.0.0-old', to_version: '0.0.0' }),
    ]);
    await TelemetryService.shutdown();
    vi.resetModules();
    ({ TelemetryService } = await import('../TelemetryService'));
    TelemetryService.initialize();
    expect(installs()).toHaveLength(1);
  });
});

describe('daily usage', () => {
  const sent = (event: string) =>
    captured.mock.calls
      .map((c) => c[0] as { event: string; properties: Record<string, unknown> })
      .filter((m) => m.event === event);

  it("sends the last closed day's active minutes with the first daily-active of a day, read from disk", async () => {
    writeFileSync(
      path.join(userData, 'telemetry.json'),
      JSON.stringify({
        instanceId: 'test',
        enabled: true,
        lastActiveDate: '2026-01-01',
        // Left by a run that crashed: no clean quit, the minutes still count.
        usage: { current: { date: '2026-01-01', activeMinutes: 75, peakBusy: 3 }, finished: null },
      }),
    );
    app.isPackaged = true;
    const { TelemetryService } = await import('../TelemetryService');
    TelemetryService.initialize();
    expect(sent('daily_active_user')[0]!.properties).toMatchObject({
      active_minutes_bucket: '1h_2h',
    });
  });

  it('sends one usage snapshot a day, with bucketed counts and the closed day’s peak', async () => {
    vi.useFakeTimers();
    // Local noon the day after the seeded one: the 65 minutes advanced below
    // never cross midnight, whenever the suite runs.
    vi.setSystemTime(new Date(2026, 0, 2, 12, 0, 0));
    try {
      writeFileSync(
        path.join(userData, 'telemetry.json'),
        JSON.stringify({
          instanceId: 'test',
          enabled: true,
          lastActiveDate: null,
          usage: { current: { date: '2026-01-01', activeMinutes: 5, peakBusy: 4 }, finished: null },
        }),
      );
      app.isPackaged = true;
      const { TelemetryService } = await import('../TelemetryService');
      TelemetryService.initialize();
      TelemetryService.noteSessions({ live: 7, busy: 2 });
      TelemetryService.setUsageSource({
        counts: () => ({ projects: 3, openTasks: 12 }),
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
      const { TelemetryService } = await import('../TelemetryService');
      await TelemetryService.shutdown();
    }
  });
});

const configOnDisk = () =>
  JSON.parse(readFileSync(path.join(userData, 'telemetry.json'), 'utf-8')) as Record<
    string,
    unknown
  >;
const events = () => captured.mock.calls.map((c) => (c[0] as { event: string }).event);

describe('opting in and out', () => {
  it('starts the client when turned on, and shuts it when turned off', async () => {
    writeConfig(false);
    app.isPackaged = true;
    const { TelemetryService } = await import('../TelemetryService');
    TelemetryService.initialize();
    expect(constructed).not.toHaveBeenCalled();

    TelemetryService.setEnabled(true);
    expect(configOnDisk().enabled).toBe(true);
    expect(constructed).toHaveBeenCalledTimes(1);
    expect(TelemetryService.capture('task_created')).toBe(true);

    TelemetryService.setEnabled(false);
    expect(configOnDisk().enabled).toBe(false);
    expect(shutdowns).toHaveBeenCalledTimes(1);
    expect(TelemetryService.capture('task_created')).toBe(false);
  });

  it('saves the choice in a dev run but starts no client there', async () => {
    writeConfig(false);
    app.isPackaged = false;
    const { TelemetryService } = await import('../TelemetryService');
    TelemetryService.initialize();
    TelemetryService.setEnabled(true);
    expect(configOnDisk().enabled).toBe(true);
    expect(constructed).not.toHaveBeenCalled();
  });

  it('saves the choice before initialize, reading the config first', async () => {
    writeConfig(true);
    app.isPackaged = true;
    const { TelemetryService } = await import('../TelemetryService');
    TelemetryService.setEnabled(false);
    expect(configOnDisk()).toMatchObject({ instanceId: 'test', enabled: false });
  });
});

describe('getStatus', () => {
  it('reports the saved choice, the env opt-out and a real-data run', async () => {
    const { TelemetryService } = await import('../TelemetryService');
    expect(TelemetryService.getStatus()).toEqual({
      enabled: true,
      envDisabled: false,
      realData: false,
    });
    writeConfig(false);
    app.isPackaged = true;
    TelemetryService.initialize();
    process.env.TELEMETRY_ENABLED = 'false';
    realDataMode = 'on';
    expect(TelemetryService.getStatus()).toEqual({
      enabled: false,
      envDisabled: true,
      realData: true,
    });
  });
});

describe('opt-outs that win', () => {
  it('TELEMETRY_ENABLED=false keeps a packaged run silent', async () => {
    writeConfig(true);
    app.isPackaged = true;
    process.env.TELEMETRY_ENABLED = 'false';
    const { TelemetryService } = await import('../TelemetryService');
    TelemetryService.initialize();
    expect(TelemetryService.isEnabled()).toBe(false);
    expect(constructed).not.toHaveBeenCalled();
  });

  it("a real-data run sends nothing and leaves the installed app's config alone", async () => {
    writeFileSync(
      path.join(userData, 'telemetry.json'),
      JSON.stringify({ instanceId: 'test', enabled: true, lastActiveDate: null, lastVersion: 'x' }),
    );
    app.isPackaged = true;
    realDataMode = 'on';
    const { TelemetryService } = await import('../TelemetryService');
    TelemetryService.initialize();
    expect(TelemetryService.isEnabled()).toBe(false);
    expect(constructed).not.toHaveBeenCalled();
    expect(configOnDisk().lastVersion).toBe('x');
  });
});

describe('capture', () => {
  async function packaged() {
    writeConfig(true);
    app.isPackaged = true;
    const { TelemetryService } = await import('../TelemetryService');
    TelemetryService.initialize();
    captured.mockClear();
    return TelemetryService;
  }

  it('drops an event not on the list', async () => {
    const t = await packaged();
    expect(t.capture('made_up')).toBe(false);
    expect(captured).not.toHaveBeenCalled();
  });

  it('caps strings, clamps numbers, keeps booleans and drops anything else', async () => {
    const t = await packaged();
    t.capture('task_created', {
      kind: 'k'.repeat(150),
      count: 5_000_000,
      task_count: -3,
      ok: false,
      source: { nested: true },
    });
    const sent = captured.mock.calls[0]![0] as {
      distinctId: string;
      properties: Record<string, unknown>;
    };
    expect(sent.distinctId).toBe('test');
    expect(sent.properties).toMatchObject({
      kind: 'k'.repeat(100),
      count: 1_000_000,
      task_count: 0,
      ok: false,
      app_version: '0.0.0',
    });
    expect(sent.properties).not.toHaveProperty('source');
  });
});

describe('shutdown', () => {
  it('sends the session and the close, stops both timers and flushes the client', async () => {
    vi.useFakeTimers();
    try {
      writeConfig(true);
      app.isPackaged = true;
      const { TelemetryService } = await import('../TelemetryService');
      TelemetryService.initialize();
      expect(vi.getTimerCount()).toBe(2);
      vi.advanceTimersByTime(90_000);
      captured.mockClear();

      await TelemetryService.shutdown();
      expect(events()).toEqual(['app_session', 'app_closed']);
      expect(captured.mock.calls[0]![0]).toMatchObject({
        properties: { session_duration_ms: 90_000 },
      });
      expect(vi.getTimerCount()).toBe(0);
      expect(shutdowns).toHaveBeenCalledWith(3_000);
      expect(TelemetryService.capture('task_created')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does nothing before initialize', async () => {
    const { TelemetryService } = await import('../TelemetryService');
    await TelemetryService.shutdown();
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
      app.isPackaged = true;
      const { TelemetryService } = await import('../TelemetryService');
      TelemetryService.initialize();
      let focused = true;
      TelemetryService.setUsageSource({
        counts: () => ({ projects: 0, openTasks: 0 }),
        isForeground: () => focused,
      });
      vi.advanceTimersByTime(2 * 60_000);
      focused = false;
      vi.advanceTimersByTime(3 * 60_000);
      expect(configOnDisk().usage).toMatchObject({
        current: { date: '2026-01-02', activeMinutes: 2 },
      });
      await TelemetryService.shutdown();
    } finally {
      vi.useRealTimers();
    }
  });

  it('sends the next daily-active once the hourly check sees a new UTC day', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(Date.UTC(2026, 0, 2, 23, 30, 0)));
    try {
      writeConfig(true);
      app.isPackaged = true;
      const { TelemetryService } = await import('../TelemetryService');
      TelemetryService.initialize();
      vi.advanceTimersByTime(60 * 60_000);
      const dates = captured.mock.calls
        .map((c) => c[0] as { event: string; properties: { date?: string } })
        .filter((m) => m.event === 'daily_active_user')
        .map((m) => m.properties.date);
      expect(dates).toEqual(['2026-01-02', '2026-01-03']);
      await TelemetryService.shutdown();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('noteSessions', () => {
  it('does nothing before initialize', async () => {
    const { TelemetryService } = await import('../TelemetryService');
    TelemetryService.noteSessions({ live: 7, busy: 9 });
    expect(() => readFileSync(path.join(userData, 'telemetry.json'))).toThrow();
  });

  it('does nothing while telemetry is off', async () => {
    writeConfig(false);
    app.isPackaged = true;
    const { TelemetryService } = await import('../TelemetryService');
    TelemetryService.initialize();
    TelemetryService.noteSessions({ live: 7, busy: 9 });
    expect(configOnDisk()).not.toHaveProperty('usage');
  });

  it("saves a new peak of busy sessions for the day's report", async () => {
    writeConfig(true);
    app.isPackaged = true;
    const { TelemetryService } = await import('../TelemetryService');
    TelemetryService.initialize();
    TelemetryService.noteSessions({ live: 4, busy: 3 });
    TelemetryService.noteSessions({ live: 4, busy: 2 });
    expect(configOnDisk().usage).toMatchObject({ current: { peakBusy: 3 } });
    await TelemetryService.shutdown();
  });
});

function writeConfig(enabled: boolean) {
  writeFileSync(
    path.join(userData, 'telemetry.json'),
    JSON.stringify({ instanceId: 'test', enabled, lastActiveDate: null }),
  );
}
