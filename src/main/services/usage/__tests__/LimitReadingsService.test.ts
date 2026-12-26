import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// The account's limits from the status lines Claude Code posts, over the real hook server, to
// what the windows are sent.
vi.mock('electron', async () => ({
  app: { getPath: () => '/tmp/dash-limit-readings-test', getLocale: () => 'en-US' },
  BrowserWindow: { getAllWindows: () => [] },
  Notification: class {
    static isSupported = () => false;
  },
  powerMonitor: new (await import('events')).EventEmitter(),
}));
const broadcast = vi.hoisted(() => vi.fn());
vi.mock('@main/utils/broadcast', () => ({ broadcast, sendTo: vi.fn() }));
const clearError = vi.hoisted(() => vi.fn());
vi.mock('@main/services/session', () => ({ activityMonitor: { clearError } }));

import { powerMonitor } from 'electron';
import type { Account } from '@shared/accounts';
import type { RateLimits } from '@shared/rateLimits';
import type { StoredTask } from '@shared/types';
import { databaseService } from '@main/db';
import { accountsService, hookServer } from '@main/services/claude';
import { limitReadingsService, usageLimitService } from '..';

const HOUR = 3600;
const now = () => Math.floor(Date.now() / 1000);
const WEEKLY = now() + 90 * HOUR;
const FIVE = now() + 4 * HOUR;

type HookPorts = Parameters<typeof hookServer.connect>[0];

let port = 0;
let root: string;
let data: string;

type Limit = [pct: number, resetsAt: number];
/** A session's status line, as its task's hook posts it; the reading is settled after. */
async function report(
  session: string,
  limits: { five?: Limit; week?: Limit },
  task = `task-${session}`,
  apiMs = 0,
) {
  const window = ([used_percentage, resets_at]: Limit) => ({ used_percentage, resets_at });
  await fetch(`http://127.0.0.1:${port}/hook/context?ptyId=${task}`, {
    method: 'POST',
    body: JSON.stringify({
      session_id: session,
      cost: { total_api_duration_ms: apiMs },
      context_window: { context_window_size: 200_000, current_usage: null },
      rate_limits: {
        ...(limits.five ? { five_hour: window(limits.five) } : {}),
        ...(limits.week ? { seven_day: window(limits.week) } : {}),
      },
    }),
  });
  await new Promise((r) => setImmediate(r));
  // One more in the same queue: it settles after the report's own.
  await limitReadingsService.noteLimits('settle', 'settle', {});
}

const login = (accountUuid: string, organizationUuid = 'org', userRateLimitTier?: string) =>
  fs.writeFileSync(
    path.join(root, '.claude.json'),
    JSON.stringify({ oauthAccount: { accountUuid, organizationUuid, userRateLimitTier } }),
  );
const restartDash = () => {
  limitReadingsService.stop();
  return limitReadingsService.start(data);
};
/** The default account's limits; null for none. */
const shown = () => limitReadingsService.get().default?.limits ?? null;
const week = () => shown()?.sevenDay?.usedPercentage;
const readingsFile = () => path.join(data, 'limit-readings.json');

beforeAll(async () => {
  port = await hookServer.start();
  // The ports a status line reaches; no other hook is posted here.
  hookServer.connect({
    isHookTarget: () => true,
    noteHookSession: () => {},
    usage: {
      noteLimits: (task: string, id: string, limits: RateLimits, apiMs: number) =>
        limitReadingsService.noteLimits(task, id, limits, apiMs),
    },
  } as unknown as HookPorts);
});
afterAll(() => hookServer.stop());
beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-limit-readings-'));
  data = path.join(root, 'data');
  fs.mkdirSync(data);
  vi.stubEnv('CLAUDE_CONFIG_DIR', root);
  login('one');
  clearError.mockClear();
  await limitReadingsService.start(data);
});
afterEach(() => {
  limitReadingsService.stop();
  vi.unstubAllEnvs();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('several accounts', () => {
  const homes = ['work', 'spare'];
  let known: Account[];
  let onAccount: Record<string, string>;

  const loginAt = (home: string, accountUuid: string) =>
    fs.writeFileSync(
      path.join(root, home, '.claude.json'),
      JSON.stringify({ oauthAccount: { accountUuid } }),
    );
  const weeks = () =>
    Object.fromEntries(
      Object.entries(limitReadingsService.get()).map(([id, { limits }]) => [
        id,
        limits.sevenDay?.usedPercentage,
      ]),
    );
  const savedLogins = () =>
    Object.keys(
      (JSON.parse(fs.readFileSync(readingsFile(), 'utf8')) as { accounts: object }).accounts,
    ).length;
  /** The next look at the state files, and what it changes. */
  const seen = (check: () => void) => vi.waitFor(check, { timeout: 3000 });

  beforeEach(async () => {
    known = [
      { id: 'default', name: 'Default', configDir: null },
      ...homes.map((id) => ({ id, name: id, configDir: path.join(root, id) })),
    ];
    for (const home of homes) {
      fs.mkdirSync(path.join(root, home));
      loginAt(home, home);
    }
    onAccount = { 'task-w': 'work', 'task-w2': 'work', 'task-s': 'spare' };
    vi.spyOn(databaseService, 'getAccounts').mockImplementation(() => known);
    vi.spyOn(databaseService, 'deleteAccount').mockImplementation((id) => {
      known = known.filter((a) => a.id !== id);
    });
    vi.spyOn(databaseService, 'getLevelValue').mockReturnValue(null);
    vi.spyOn(databaseService, 'getTask').mockImplementation(
      (id) => ({ id, sessionHome: onAccount[id] ?? 'default' }) as StoredTask,
    );
    accountsService.start();
    limitReadingsService.stop();
    await limitReadingsService.start(data, { pollMs: 50 });
  });
  afterEach(() => {
    usageLimitService.stop();
    known = [];
    accountsService.start();
    vi.restoreAllMocks();
  });

  it('files two that report in turn each under its own', async () => {
    await report('a', { week: [10, WEEKLY] });
    await report('w', { five: [30, FIVE], week: [70, WEEKLY] });
    await report('a', { week: [11, WEEKLY] });
    await report('w', { five: [30, FIVE], week: [71, WEEKLY] });
    expect(weeks()).toEqual({ default: 11, work: 71 });
    expect(shown()).not.toHaveProperty('fiveHour');
    await restartDash();
    expect(weeks()).toEqual({ default: 11, work: 71 });
  });

  it('files a report under the account its task was on as it came, the task gone since', async () => {
    const limits = { sevenDay: { usedPercentage: 70, resetsAt: WEEKLY } };
    const filed = limitReadingsService.noteLimits('task-w', 's', limits);
    onAccount = {};
    await filed;
    expect(weeks()).toEqual({ work: 70 });
  });

  it('says how old each is: a reply makes it new, though its figure is the same, a repeat does not', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    try {
      const at = Date.now();
      const heardAt = () => limitReadingsService.get().work?.heardAt;
      await report('w', {});
      await report('w', { week: [70, WEEKLY] }, undefined, 100);
      await report('a', { week: [10, WEEKLY] });
      expect(heardAt()).toBe(at);
      vi.setSystemTime(at + 10 * 60_000);
      await report('w', { week: [70, WEEKLY] }, undefined, 100);
      await report('w', { week: [70, WEEKLY] }, 'task-w2', 900);
      await report('a', { week: [11, WEEKLY] });
      expect(heardAt()).toBe(at);
      await report('w', { week: [70, WEEKLY] }, 'task-w2', 1000);
      expect(heardAt()).toBe(at + 10 * 60_000);
    } finally {
      vi.useRealTimers();
    }
  });

  it('are no newer for a reply that brings no limits, as on an API key', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    try {
      const at = Date.now();
      await report('w', {});
      await report('w', { week: [70, WEEKLY] }, undefined, 100);
      vi.setSystemTime(at + 3 * HOUR * 1000);
      await report('key', {}, 'task-w2', 100);
      await report('key', {}, 'task-w2', 500);
      expect(limitReadingsService.get().work?.heardAt).toBe(at);
    } finally {
      vi.useRealTimers();
    }
  });

  it('are no newer for a reply that repeats another figure than the one held', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    try {
      const at = Date.now();
      await report('w', {});
      await report('w', { week: [70, WEEKLY] }, undefined, 100);
      await report('v', {}, 'task-w2');
      await report('v', { week: [80, WEEKLY] }, 'task-w2', 100);
      vi.setSystemTime(at + 3 * HOUR * 1000);
      await report('w', { week: [70, WEEKLY] }, undefined, 500);
      expect(limitReadingsService.get().work?.heardAt).toBe(at);
    } finally {
      vi.useRealTimers();
    }
  });

  it('are of unknown age where the report that brought them is, until a reply', async () => {
    await report('w', {});
    await report('w', { week: [70, WEEKLY] }, undefined, 100);
    await restartDash();
    await report('w', { week: [75, WEEKLY] }, undefined, 200);
    expect(weeks()).toEqual({ work: 75 });
    expect(limitReadingsService.get().work?.heardAt).toBeNull();
    await report('w', { week: [75, WEEKLY] }, undefined, 300);
    expect(limitReadingsService.get().work?.heardAt).toEqual(expect.any(Number));
  });

  it('take no figure a session got under another login while Dash was closed', async () => {
    await report('w', { week: [70, WEEKLY] });
    limitReadingsService.stop();
    loginAt('work', 'somebody-else');
    await limitReadingsService.start(data);
    await report('w', { week: [75, WEEKLY] });
    await report('cleared', { week: [75, WEEKLY] }, 'task-w');
    await restartDash();
    await report('cleared', { week: [76, WEEKLY] }, 'task-w');
    expect(weeks()).toEqual({});
    await report('cleared', { week: [5, WEEKLY] }, 'task-w');
    expect(weeks()).toEqual({ work: 5 });
  });

  it('take a figure set aside so once a reply says it again', async () => {
    await report('w', { week: [70, WEEKLY] }, undefined, 100);
    limitReadingsService.stop();
    loginAt('work', 'somebody-else');
    await limitReadingsService.start(data);
    await report('w', { week: [75, WEEKLY] }, undefined, 200);
    await report('w', { week: [75, WEEKLY] }, undefined, 200);
    expect(weeks()).toEqual({});
    await report('w', { week: [75, WEEKLY] }, undefined, 300);
    expect(weeks()).toEqual({ work: 75 });
    expect(limitReadingsService.get().work?.heardAt).toEqual(expect.any(Number));
  });

  it('take no figure of the login before for longer API time alone, as after a request that failed', async () => {
    await report('w', { week: [70, WEEKLY] }, undefined, 100);
    loginAt('work', 'somebody-else');
    await seen(() => expect(weeks()).toEqual({}));
    await report('w', { week: [70, WEEKLY] }, undefined, 300);
    expect(weeks()).toEqual({});
  });

  it('show the same where one login is signed in to two', async () => {
    loginAt('spare', 'work');
    await seen(() =>
      expect(limitReadingsService.loginKey('spare')).toBe(limitReadingsService.loginKey('work')),
    );
    await report('w', { week: [70, WEEKLY] });
    const { work, spare } = limitReadingsService.get();
    expect(spare).toEqual(work);
    expect(weeks()).toEqual({ work: 70, spare: 70 });
  });

  it('show none of who was signed in before, with no report to say so', async () => {
    await report('w', { week: [70, WEEKLY] });
    const before = limitReadingsService.get().work!.login;
    broadcast.mockClear();
    loginAt('work', 'somebody-else');
    await seen(() => expect(weeks()).toEqual({}));
    expect(broadcast).toHaveBeenCalledWith('usage:rateLimits', {});
    await report('w', { week: [70, WEEKLY] });
    expect(weeks()).toEqual({});
    await report('w', { week: [5, WEEKLY] });
    expect(weeks()).toEqual({ work: 5 });
    expect(limitReadingsService.get().work!.login).not.toBe(before);
  });

  it('forget one that is removed, and follow it no more', async () => {
    await report('a', { week: [10, WEEKLY] });
    await report('w', { week: [70, WEEKLY] });
    expect(savedLogins()).toBe(2);
    onAccount = {};
    accountsService.remove('work');
    expect(weeks()).toEqual({ default: 10 });
    await seen(() => expect(savedLogins()).toBe(1));
  });

  describe('at a limit', () => {
    const hits = () => Object.keys(usageLimitService.get());
    const HIT = "You've hit your weekly limit";

    it('are each at their own, until a turn on that account succeeds', async () => {
      await report('w', { week: [97, WEEKLY] });
      expect(await usageLimitService.noteRateLimited('task-w', HIT)).toMatchObject({
        hit: { resetsAt: WEEKLY },
      });
      expect(await usageLimitService.noteRateLimited('task-w2', HIT)).toBeNull();
      expect(await usageLimitService.noteRateLimited('task-s', HIT)).toMatchObject({
        hit: { resetsAt: 0 },
      });
      expect(hits()).toEqual(['work', 'spare']);
      usageLimitService.noteLimitOver('task-a');
      usageLimitService.noteLimitOver('task-s');
      expect(hits()).toEqual(['work']);
      expect(clearError.mock.calls).toEqual([['task-s', 'rate_limit']]);
      usageLimitService.noteLimitOver('task-w2');
      expect(hits()).toEqual([]);
      expect(clearError).toHaveBeenCalledWith('task-w', 'rate_limit');
    });

    it('are over each at its own reset', async () => {
      await report('w', { five: [97, FIVE] });
      await report('s', { week: [97, WEEKLY] });
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: Date.now() });
      try {
        await usageLimitService.noteRateLimited('task-w', undefined);
        await usageLimitService.noteRateLimited('task-s', undefined);
        vi.advanceTimersByTime(4 * HOUR * 1000);
        expect(hits()).toEqual(['spare']);
        vi.advanceTimersByTime(90 * HOUR * 1000);
        expect(hits()).toEqual([]);
      } finally {
        vi.useRealTimers();
      }
    });

    it('leave it behind with the login where a report is the first to show who is signed in', async () => {
      limitReadingsService.stop();
      await limitReadingsService.start(data, { pollMs: 60_000 });
      await report('w', { week: [97, WEEKLY] });
      await report('a', { week: [96, WEEKLY] });
      await usageLimitService.noteRateLimited('task-w', HIT);
      await usageLimitService.noteRateLimited('task-a', HIT);
      const sent = () =>
        Object.keys(
          broadcast.mock.calls.filter(([c]) => c === 'usage:limit').at(-1)?.[1] as object,
        );
      expect(sent()).toEqual(['default', 'work']);
      loginAt('work', 'somebody-else');
      await report('w', { week: [5, WEEKLY] });
      expect(sent()).toEqual(['default']);
      login('somebody-else-too');
      await report('a', { week: [5, WEEKLY] });
      expect(sent()).toEqual([]);
    });

    it('are named in one notice where one login is signed in to two', async () => {
      const named = async (task: string) =>
        (await usageLimitService.noteRateLimited(task, HIT))?.account;
      expect(await named('task-a')).toBe('Default');
      loginAt('spare', 'work');
      await seen(() =>
        expect(limitReadingsService.loginKey('spare')).toBe(limitReadingsService.loginKey('work')),
      );
      expect(await named('task-w')).toBe('work and spare');
      expect(await named('task-s')).toBeUndefined();
    });

    it('are told of, and at it, where the login just signed in to is at its own', async () => {
      limitReadingsService.stop();
      await limitReadingsService.start(data, { pollMs: 60_000 });
      await usageLimitService.noteRateLimited('task-w', HIT);
      loginAt('work', 'somebody-else');
      expect(await usageLimitService.noteRateLimited('task-w', HIT)).toMatchObject({
        account: 'work',
      });
      expect(hits()).toEqual(['work']);
    });

    it('leave it behind with the login: its tasks go back at the next turn there', async () => {
      await usageLimitService.noteRateLimited('task-w', HIT);
      broadcast.mockClear();
      loginAt('work', 'somebody-else');
      await seen(() => expect(hits()).toEqual([]));
      expect(broadcast).toHaveBeenCalledWith('usage:limit', {});
      expect(clearError).not.toHaveBeenCalled();
      usageLimitService.noteLimitOver('task-w2');
      expect(clearError.mock.calls).toEqual([['task-w', 'rate_limit']]);
      loginAt('work', 'work');
      await seen(() => expect(hits()).toEqual(['work']));
    });
  });
});

describe('the limits a reset lowers', () => {
  it('follows a session whose figure fell, the reset time as it was', async () => {
    await report('a', { week: [81, WEEKLY] });
    await report('a', { week: [2, WEEKLY] });
    expect(week()).toBe(2);
  });

  it('ignores an idle session that says its old figure again, its reset time a second off', async () => {
    await report('idle', { week: [81, WEEKLY] });
    await report('a', { week: [80, WEEKLY] });
    await report('a', { week: [2, WEEKLY] });
    await report('idle', { week: [81, WEEKLY + 1] });
    expect(week()).toBe(2);
  });

  it('still ignores it after a restart of Dash', async () => {
    await report('idle', { week: [81, WEEKLY] });
    await report('a', { week: [80, WEEKLY] });
    await report('a', { week: [2, WEEKLY] });
    await restartDash();
    expect(week()).toBe(2);
    await report('idle', { week: [81, WEEKLY - 1] });
    expect(week()).toBe(2);
  });
});

describe('the figures a process keeps under another session id', () => {
  /** Task a's process last heard 81%; since, the limit was reset and b replied. */
  const resetSinceA = async () => {
    await report('a', { week: [81, WEEKLY] });
    await report('b', {});
    await report('b', { week: [2, WEEKLY] });
  };

  it('change nothing after /clear or /branch, over a restart of Dash, until its next reply', async () => {
    await resetSinceA();
    await report('cleared', { week: [81, WEEKLY] }, 'task-a');
    expect(week()).toBe(2);
    await restartDash();
    await report('cleared', { week: [81, WEEKLY] }, 'task-a');
    expect(week()).toBe(2);
    await report('cleared', { week: [30, WEEKLY] }, 'task-a');
    expect(week()).toBe(30);
  });

  it('change nothing after /resume of a session that last said another', async () => {
    await report('a', { week: [70, WEEKLY] });
    await report('later', { week: [81, WEEKLY] }, 'task-a');
    await report('b', {});
    await report('b', { week: [2, WEEKLY] });
    await report('a', { week: [81, WEEKLY] }, 'task-a');
    expect(week()).toBe(2);
  });

  it("are not a /fork copy's, which runs beside its idle parent in one task", async () => {
    await resetSinceA();
    await report('fork', {}, 'task-a');
    await report('fork', { week: [9, WEEKLY] }, 'task-a');
    await report('a', { week: [81, WEEKLY] });
    expect(week()).toBe(9);
  });
});

describe("a process's first reply", () => {
  it('is believed when lower, as the process said nothing before it', async () => {
    await report('a', { week: [81, WEEKLY] });
    await report('new', {});
    await report('new', { week: [2, WEEKLY] });
    expect(week()).toBe(2);
  });
});

describe('replies that land out of order', () => {
  it('step the reading back by none of the few points a slower one is behind', async () => {
    await report('slow', { week: [55, WEEKLY] });
    await report('a', { week: [55, WEEKLY] });
    await report('a', { week: [60, WEEKLY] });
    await report('slow', { week: [56, WEEKLY] });
    expect(week()).toBe(60);
  });
});

describe('a report of unknown age', () => {
  it("is a task's first: taken when higher, not when lower", async () => {
    await report('a', { five: [5, FIVE], week: [37, WEEKLY] });
    await report('running', { week: [25, WEEKLY] });
    expect(shown()).toEqual({
      fiveHour: { usedPercentage: 5, resetsAt: FIVE },
      sevenDay: { usedPercentage: 37, resetsAt: WEEKLY },
    });
    await report('new', { week: [40, WEEKLY] });
    expect(week()).toBe(40);
  });

  it("is a session's first since Dash started, though its figure moved meanwhile", async () => {
    await report('a', { week: [50, WEEKLY] });
    await report('b', { week: [70, WEEKLY] });
    await restartDash();
    await report('a', { week: [60, WEEKLY] });
    expect(week()).toBe(70);
    await report('a', { week: [3, WEEKLY] });
    expect(week()).toBe(3);
  });
});

describe('windows', () => {
  it('takes a later window over a fuller earlier one', async () => {
    await report('a', { five: [90, FIVE] });
    await report('b', { five: [2, FIVE + 5 * HOUR] });
    expect(shown()?.fiveHour?.usedPercentage).toBe(2);
  });

  it('takes no earlier window from a report that may be old', async () => {
    await report('a', { five: [2, FIVE] });
    await report('b', { five: [90, FIVE - HOUR] });
    expect(shown()?.fiveHour?.usedPercentage).toBe(2);
  });

  it('keeps the running window when a reply still names the one that ended', async () => {
    await report('a', { five: [2, FIVE], week: [40, WEEKLY] });
    await report('a', { five: [90, now() - 60], week: [41, WEEKLY] });
    expect(shown()?.fiveHour?.usedPercentage).toBe(2);
  });

  it('sends the limits again as the machine wakes, where a timer runs late', async () => {
    await report('a', { five: [80, FIVE], week: [40, WEEKLY] });
    broadcast.mockClear();
    vi.useFakeTimers({ toFake: ['Date'], now: (FIVE + 60) * 1000 });
    try {
      powerMonitor.emit('resume');
      expect(broadcast.mock.calls).toEqual([
        [
          'usage:rateLimits',
          {
            default: expect.objectContaining({
              limits: { fiveHour: null, sevenDay: { usedPercentage: 40, resetsAt: WEEKLY } },
            }),
          },
        ],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('sends nothing once stopped, neither as a window ends nor as the machine wakes', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: Date.now() });
    try {
      await limitReadingsService.noteLimits('task-a', 'a', {
        fiveHour: { usedPercentage: 80, resetsAt: FIVE },
      });
      limitReadingsService.stop();
      broadcast.mockClear();
      vi.advanceTimersByTime(5 * HOUR * 1000);
      powerMonitor.emit('resume');
      expect(broadcast).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('reads no window that has ended', async () => {
    await report('a', { five: [80, now() - 60], week: [40, WEEKLY] });
    expect(shown()).toEqual({
      fiveHour: null,
      sevenDay: { usedPercentage: 40, resetsAt: WEEKLY },
    });
  });

  it('tells the windows of Dash as one ends, with no session reporting', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: Date.now() });
    try {
      await limitReadingsService.noteLimits('task-a', 'a', {
        fiveHour: { usedPercentage: 80, resetsAt: FIVE },
        sevenDay: { usedPercentage: 40, resetsAt: WEEKLY },
      });
      broadcast.mockClear();
      vi.advanceTimersByTime(4 * HOUR * 1000);
      expect(broadcast.mock.calls).toEqual([
        [
          'usage:rateLimits',
          {
            default: expect.objectContaining({
              limits: { fiveHour: null, sevenDay: { usedPercentage: 40, resetsAt: WEEKLY } },
            }),
          },
        ],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reads no figure where a limit names none', async () => {
    await report('a', { week: [40, WEEKLY] });
    await report('a', { week: [undefined as unknown as number, WEEKLY] });
    expect(week()).toBe(40);
  });
});

describe('the limits an account has', () => {
  const known = () => Object.keys(shown() ?? {});

  it('are none before the first report', async () => {
    await report('a', {});
    expect(shown()).toBeNull();
  });

  it('are those it has reported, not one it never did', async () => {
    await report('a', { week: [40, WEEKLY] });
    await report('a', { week: [41, WEEKLY] });
    expect(known()).toEqual(['sevenDay']);
  });

  it('keep one that ended and is left out since, over a restart of Dash', async () => {
    await report('a', { five: [30, now() - 60], week: [40, WEEKLY] });
    await report('a', { week: [41, WEEKLY] });
    await restartDash();
    expect(shown()).toEqual({
      fiveHour: null,
      sevenDay: { usedPercentage: 41, resetsAt: WEEKLY },
    });
  });

  it('are kept over a restart when no window is running', async () => {
    await report('a', { five: [30, now() - 60], week: [40, now() - 60] });
    await restartDash();
    expect(shown()).toEqual({ fiveHour: null, sevenDay: null });
  });

  it('are kept when a window ends while Dash is closed', async () => {
    await report('a', { five: [30, FIVE], week: [40, WEEKLY] });
    limitReadingsService.stop();
    vi.useFakeTimers({ toFake: ['Date'], now: (FIVE + 60) * 1000 });
    try {
      await limitReadingsService.start(data);
      expect(shown()).toEqual({
        fiveHour: null,
        sevenDay: { usedPercentage: 40, resetsAt: WEEKLY },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("are the new account's after a login as another", async () => {
    await report('a', { five: [30, FIVE], week: [40, WEEKLY] });
    login('two');
    await report('a', { week: [5, WEEKLY] });
    expect(known()).toEqual(['sevenDay']);
  });

  it('are learned again after a change of plan, but for a window still running', async () => {
    login('one', 'org', 'max');
    await report('a', { five: [30, now() - 60], week: [40, WEEKLY] });
    expect(known()).toEqual(['fiveHour', 'sevenDay']);
    login('one', 'org', 'other');
    await report('b', { week: [1, WEEKLY] });
    expect(shown()).toEqual({
      sevenDay: { usedPercentage: 40, resetsAt: WEEKLY },
    });
  });

  it("are the new plan's once a window it doesn't have ends, over a restart of Dash", async () => {
    login('one', 'org', 'max');
    await report('a', { five: [30, FIVE], week: [40, WEEKLY] });
    login('one', 'org', 'other');
    await report('a', { week: [41, WEEKLY] });
    expect(known()).toEqual(['fiveHour', 'sevenDay']);
    vi.useFakeTimers({ toFake: ['Date'], now: (FIVE + 60) * 1000 });
    try {
      expect(known()).toEqual(['sevenDay']);
      fs.writeFileSync(path.join(root, '.claude.json'), '{"oauthAcc');
      await restartDash();
      expect(known()).toEqual(['sevenDay']);
      login('one', 'org', 'max');
      await restartDash();
      expect(known()).toEqual(['fiveHour', 'sevenDay']);
    } finally {
      vi.useRealTimers();
    }
  });

  it("go by the organization's plan where the person has none of their own", async () => {
    const organizationPlan = (organizationRateLimitTier: string) =>
      fs.writeFileSync(
        path.join(root, '.claude.json'),
        JSON.stringify({ oauthAccount: { accountUuid: 'one', organizationRateLimitTier } }),
      );
    organizationPlan('max');
    await report('a', { five: [30, now() - 60], week: [40, WEEKLY] });
    organizationPlan('other');
    await report('a', { week: [41, WEEKLY] });
    expect(known()).toEqual(['sevenDay']);
  });

  it('are not learned from the figures a session carries over a login, as after /clear', async () => {
    await report('idle', { five: [30, FIVE], week: [40, WEEKLY] });
    login('two');
    await report('a', { week: [5, WEEKLY] });
    await report('cleared', { five: [30, FIVE], week: [40, WEEKLY] }, 'task-idle');
    expect(shown()).toEqual({
      sevenDay: { usedPercentage: 5, resetsAt: WEEKLY },
    });
  });

  it('are not forgotten while the plan is not named, nor those reported under none', async () => {
    login('one', 'org', 'max');
    await report('a', { five: [30, now() - 60], week: [40, WEEKLY] });
    login('one');
    await restartDash();
    expect(known()).toEqual(['fiveHour', 'sevenDay']);
    await report('a', { five: [31, now() - 60], week: [41, WEEKLY] });
    login('one', 'org', 'other');
    await report('a', { week: [42, WEEKLY] });
    expect(known()).toEqual(['fiveHour', 'sevenDay']);
  });

  it('go by the plan last read while the state file cannot be read', async () => {
    login('one', 'org', 'max');
    await report('a', { five: [30, now() - 60], week: [40, WEEKLY] });
    login('one', 'org', 'other');
    await report('a', { week: [41, WEEKLY] });
    fs.writeFileSync(path.join(root, '.claude.json'), '{"oauthAcc');
    await report('a', { week: [42, WEEKLY] });
    expect(known()).toEqual(['sevenDay']);
  });
});

describe('accounts', () => {
  it("keeps each account's reading, an idle session's old figure out of the new one's", async () => {
    await report('a', { five: [30, FIVE], week: [81, WEEKLY] });
    await report('idle', { week: [81, WEEKLY] });
    login('two');
    await report('a', { week: [5, WEEKLY] });
    await report('idle', { week: [81, WEEKLY] });
    expect(shown()).toEqual({
      sevenDay: { usedPercentage: 5, resetsAt: WEEKLY },
    });
    login('one');
    await restartDash();
    expect(week()).toBe(81);
  });

  it('holds two organizations of one account apart', async () => {
    await report('a', { week: [81, WEEKLY] });
    login('one', 'other');
    await restartDash();
    expect(shown()).toBeNull();
  });

  it("stays with the account while Claude Code's state file can't be read", async () => {
    await report('a', { week: [81, WEEKLY] });
    fs.writeFileSync(path.join(root, '.claude.json'), '{"oauthAcc');
    await report('a', { week: [82, WEEKLY] });
    expect(week()).toBe(82);
    login('one');
    await restartDash();
    expect(week()).toBe(82);
  });

  it('saves no account id', async () => {
    login('account-id', 'organization-id');
    await report('a', { week: [81, WEEKLY] });
    const saved = fs.readdirSync(data).map((f) => fs.readFileSync(path.join(data, f), 'utf8'));
    expect(saved.join()).toContain('81');
    expect(saved.join()).not.toMatch(/account-id|organization-id/);
  });
});

it('names the limit a hit that names none was on: the one nearest full', async () => {
  await report('a', { five: [30, FIVE], week: [95, WEEKLY] });
  const hit = await usageLimitService.noteRateLimited('task-a', undefined);
  usageLimitService.stop();
  expect(hit).toEqual({
    hit: { limit: 'sevenDay', resetsAt: WEEKLY, hitAt: expect.any(Number) },
    account: undefined,
  });
});

describe('the saved readings', () => {
  it('are neither written nor sent for a status line that says nothing new', async () => {
    await report('a', { week: [81, WEEKLY] });
    fs.rmSync(readingsFile());
    broadcast.mockClear();
    await report('a', { week: [81, WEEKLY] });
    expect(fs.existsSync(readingsFile())).toBe(false);
    expect(broadcast).not.toHaveBeenCalled();
  });

  it('keep no session whose windows have all ended', async () => {
    const saved = () =>
      Object.keys(
        (JSON.parse(fs.readFileSync(readingsFile(), 'utf8')) as { sessions: object }).sessions,
      );
    await report('five', { five: [80, FIVE] });
    await report('week', { week: [40, WEEKLY] });
    expect(saved()).toEqual(['five', 'week']);
    vi.useFakeTimers({ toFake: ['Date'], now: (FIVE + 60) * 1000 });
    try {
      await report('week', { week: [41, WEEKLY] });
      expect(saved()).toEqual(['week']);
    } finally {
      vi.useRealTimers();
    }
  });
});

it('reads the file of a Dash that had one account, whose figures have no known age', async () => {
  await report('a', { week: [81, WEEKLY] });
  const { logins, accounts, sessions } = JSON.parse(fs.readFileSync(readingsFile(), 'utf8'));
  limitReadingsService.stop();
  const { key, plan } = logins.default;
  delete accounts[key].heardAt;
  const old = { account: key, plan, accounts, sessions };
  fs.writeFileSync(readingsFile(), JSON.stringify(old));
  // Who is signed in is the file's to say, as it can't be read now.
  fs.writeFileSync(path.join(root, '.claude.json'), '{"oauthAcc');
  await limitReadingsService.start(data);
  expect(week()).toBe(81);
  expect(limitReadingsService.get().default?.heardAt).toBeNull();
});

it('starts empty on a file it does not know, and logs none of its keys', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  limitReadingsService.stop();
  fs.writeFileSync(
    readingsFile(),
    JSON.stringify({ account: null, accounts: { 'account-key': 1 }, sessions: {} }),
  );
  await limitReadingsService.start(data);
  expect(shown()).toBeNull();
  expect(logged).toHaveBeenCalledOnce();
  expect(logged.mock.calls.flat().map(String).join()).not.toContain('account-key');
  await report('a', { week: [81, WEEKLY] });
  expect(week()).toBe(81);
});
