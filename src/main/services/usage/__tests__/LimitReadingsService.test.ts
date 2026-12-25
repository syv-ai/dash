import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// The account's limits from the status lines Claude Code posts, over the real hook server, to
// what the windows are sent.
vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/dash-limit-readings-test', getLocale: () => 'en-US' },
  BrowserWindow: { getAllWindows: () => [] },
  Notification: class {
    static isSupported = () => false;
  },
}));
const broadcast = vi.hoisted(() => vi.fn());
vi.mock('@main/utils/broadcast', () => ({ broadcast, sendTo: vi.fn() }));
vi.mock('@main/services/session', () => ({ activityMonitor: { clearError: vi.fn() } }));

import type { RateLimits } from '@shared/rateLimits';
import { hookServer } from '@main/services/claude';
import { limitReadingsService } from '..';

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
async function report(session: string, limits: { five?: Limit; week?: Limit }) {
  const window = ([used_percentage, resets_at]: Limit) => ({ used_percentage, resets_at });
  await fetch(`http://127.0.0.1:${port}/hook/context?ptyId=task-${session}`, {
    method: 'POST',
    body: JSON.stringify({
      session_id: session,
      context_window: { context_window_size: 200_000, current_usage: null },
      rate_limits: {
        ...(limits.five ? { five_hour: window(limits.five) } : {}),
        ...(limits.week ? { seven_day: window(limits.week) } : {}),
      },
    }),
  });
  await new Promise((r) => setImmediate(r));
  // One more in the same queue: it settles after the report's own.
  await limitReadingsService.noteLimits('settle', {});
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
const week = () => limitReadingsService.get()?.sevenDay?.usedPercentage;

beforeAll(async () => {
  port = await hookServer.start();
  // The ports a status line reaches; no other hook is posted here.
  hookServer.connect({
    isHookTarget: () => true,
    noteHookSession: () => {},
    usage: {
      noteLimits: (id: string, limits: RateLimits) => limitReadingsService.noteLimits(id, limits),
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
  await limitReadingsService.start(data);
});
afterEach(() => {
  limitReadingsService.stop();
  vi.unstubAllEnvs();
  fs.rmSync(root, { recursive: true, force: true });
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

describe('a report of unknown age', () => {
  it("is a new session's first: taken when higher, not when lower", async () => {
    await report('a', { five: [5, FIVE], week: [37, WEEKLY] });
    await report('resumed', { week: [25, WEEKLY] });
    expect(limitReadingsService.get()).toEqual({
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
    expect(limitReadingsService.get()?.fiveHour?.usedPercentage).toBe(2);
  });

  it('reads no window that has ended', async () => {
    await report('a', { five: [80, now() - 60], week: [40, WEEKLY] });
    expect(limitReadingsService.get()).toEqual({
      fiveHour: null,
      sevenDay: { usedPercentage: 40, resetsAt: WEEKLY },
    });
  });

  it('tells the windows of Dash as one ends, with no session reporting', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: Date.now() });
    try {
      await limitReadingsService.noteLimits('a', {
        fiveHour: { usedPercentage: 80, resetsAt: FIVE },
        sevenDay: { usedPercentage: 40, resetsAt: WEEKLY },
      });
      broadcast.mockClear();
      vi.advanceTimersByTime(4 * HOUR * 1000);
      expect(broadcast.mock.calls).toEqual([
        [
          'usage:rateLimits',
          { fiveHour: null, sevenDay: { usedPercentage: 40, resetsAt: WEEKLY } },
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
  const known = () => Object.keys(limitReadingsService.get() ?? {});

  it('are none before the first report', async () => {
    await report('a', {});
    expect(limitReadingsService.get()).toBeNull();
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
    expect(limitReadingsService.get()).toEqual({
      fiveHour: null,
      sevenDay: { usedPercentage: 41, resetsAt: WEEKLY },
    });
  });

  it('are kept over a restart when no window is running', async () => {
    await report('a', { five: [30, now() - 60], week: [40, now() - 60] });
    await restartDash();
    expect(limitReadingsService.get()).toEqual({ fiveHour: null, sevenDay: null });
  });

  it('are kept when a window ends while Dash is closed', async () => {
    await report('a', { five: [30, FIVE], week: [40, WEEKLY] });
    limitReadingsService.stop();
    vi.useFakeTimers({ toFake: ['Date'], now: (FIVE + 60) * 1000 });
    try {
      await limitReadingsService.start(data);
      expect(limitReadingsService.get()).toEqual({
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
    expect(limitReadingsService.get()).toEqual({
      sevenDay: { usedPercentage: 40, resetsAt: WEEKLY },
    });
  });

  it('are not forgotten where the plan is not named', async () => {
    login('one', 'org', 'max');
    await report('a', { five: [30, now() - 60], week: [40, WEEKLY] });
    login('one');
    await report('a', { week: [41, WEEKLY] });
    login('one', 'org', 'max');
    await report('a', { week: [42, WEEKLY] });
    expect(known()).toEqual(['fiveHour', 'sevenDay']);
  });
});

describe('accounts', () => {
  it("keeps each account's reading, an idle session's old figure out of the new one's", async () => {
    await report('a', { five: [30, FIVE], week: [81, WEEKLY] });
    await report('idle', { week: [81, WEEKLY] });
    login('two');
    await report('a', { week: [5, WEEKLY] });
    await report('idle', { week: [81, WEEKLY] });
    expect(limitReadingsService.get()).toEqual({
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
    expect(limitReadingsService.get()).toBeNull();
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

it('starts empty on a file it does not know', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  limitReadingsService.stop();
  fs.writeFileSync(path.join(data, 'limit-readings.json'), '{"accounts":[]}');
  await limitReadingsService.start(data);
  expect(limitReadingsService.get()).toBeNull();
  await report('a', { week: [81, WEEKLY] });
  expect(week()).toBe(81);
});
