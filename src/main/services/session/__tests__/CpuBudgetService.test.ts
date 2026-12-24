import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { brokenOnWindows } from '@shared/__tests__/helpers/platform';
import { execFileSync } from 'child_process';
import { EventEmitter } from 'events';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { ActivityInfo, ActivityState } from '@shared/activity';

vi.mock('electron', () => ({ app: {}, BrowserWindow: { getAllWindows: () => [] } }));

import { activityEvents, activityMonitor, type ActivityEventMap } from '../ActivityMonitor';
import { cpuBudgetScript } from '../cpuBudget';
import { CpuBudgetService } from '../CpuBudgetService';

const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;

let dir: string;
let file: string;
let events: EventEmitter<ActivityEventMap>;
let supervisor: EventEmitter;
let activity: Record<string, ActivityInfo>;
let service: CpuBudgetService;

beforeEach(() => {
  // Its hook is written on macOS and Linux only.
  Object.defineProperty(process, 'platform', { ...platform, value: 'linux' });
  vi.useFakeTimers();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "dash's budget-"));
  file = path.join(dir, 'session-env', 'cpu-budget.sh');
  events = new EventEmitter();
  supervisor = new EventEmitter();
  activity = {};
  service = new CpuBudgetService({
    events,
    listings: supervisor,
    activity: () => activity,
    cores: () => 12,
    file: () => file,
  });
});
afterEach(() => {
  service.dispose();
  vi.useRealTimers();
  Object.defineProperty(process, 'platform', platform);
  fs.rmSync(dir, { recursive: true, force: true });
});

/** The sessions' states change, and the monitor says so. */
function become(...states: ActivityState[]): void {
  activity = Object.fromEntries(states.map((state, i) => [`t${i}`, { state }]));
  events.emit('change', activity);
}

/** The supervisor's listing: each job's state is applied, then it says so. */
function listed(...states: ActivityState[]): void {
  become(...states);
  supervisor.emit('sessions', []);
}

/** Dash up and past its first listing, with nothing working. */
function boot(): void {
  service.start();
  listed();
  written();
}

const settle = () => vi.advanceTimersByTime(1000);

/** The budget written since the last call, or null when nothing was. */
function written(): string | null {
  if (!fs.existsSync(file)) return null;
  const text = fs.readFileSync(file, 'utf8');
  fs.rmSync(file);
  return /DASH_CPU_BUDGET=(\d+)/.exec(text)![1]!;
}

describe('CpuBudgetService', () => {
  it('writes every core at its first start, before any listing', () => {
    service.start();
    expect(written()).toBe('12');
  });

  it("keeps the last run's budget until the first listing says who works", () => {
    fs.mkdirSync(path.dirname(file));
    fs.writeFileSync(file, cpuBudgetScript(2));
    service.start();
    // A pane opens before the listing: an idle row, and a change.
    become('idle');
    settle();
    expect(written()).toBe('2');
    listed('busy', 'busy', 'busy', 'busy', 'busy', 'busy');
    expect(written()).toBe('2');
    become('busy', 'busy', 'busy', 'busy');
    settle();
    expect(written()).toBe('3');
  });

  it('follows the tasks in the middle of a turn, and counts only those', () => {
    boot();
    become('busy', 'busy', 'waiting', 'idle', 'stopped', 'error');
    settle();
    expect(written()).toBe('4');
    become('busy', 'idle');
    settle();
    expect(written()).toBe('12');
  });

  it('has the share ready for a command before the person approves it', () => {
    const live = new CpuBudgetService({
      events: activityEvents,
      listings: supervisor,
      activity: () => activityMonitor.getAll(),
      cores: () => 12,
      file: () => file,
    });
    live.start();
    supervisor.emit('sessions', []);
    activityMonitor.register('a', 0);
    activityMonitor.register('b', 0);
    try {
      activityMonitor.setBusy('a');
      const call = { toolName: 'Bash', toolInput: { command: 'pnpm test' } };
      activityMonitor.setBusy('b');
      activityMonitor.openPermissionPrompt('b', call, { answersReported: true });
      settle();
      expect(written()).toBe('6');
      // Approved: the call's end is the first Dash hears of it.
      activityMonitor.setToolEnd('b', call);
      settle();
      expect(written()).toBeNull();
      // Its turn over, b waits for the next message, which takes no share.
      activityMonitor.endTurn('b');
      settle();
      settle();
      expect(written()).toBe('12');
    } finally {
      live.dispose();
      activityMonitor.unregister('a');
      activityMonitor.unregister('b');
    }
  });

  it('writes a second after the first change, however many follow', () => {
    boot();
    become('busy', 'busy');
    vi.advanceTimersByTime(999);
    become('busy', 'busy', 'busy');
    vi.advanceTimersByTime(1);
    expect(written()).toBe('4');
  });

  it('writes a burst of changes once, as it ended', () => {
    boot();
    become('busy', 'busy');
    become('busy', 'busy', 'busy');
    vi.advanceTimersByTime(999);
    expect(written()).toBeNull();
    become('busy', 'busy', 'busy', 'busy');
    settle();
    expect(written()).toBe('3');
    settle();
    expect(written()).toBeNull();
  });

  it('writes nothing when the count changes and the budget does not', () => {
    boot();
    become('busy');
    settle();
    expect(written()).toBeNull();
  });

  it('writes nothing after dispose, a pending change or first listing included', () => {
    service.start();
    written();
    service.dispose();
    listed('busy', 'busy');
    expect(written()).toBeNull();

    boot();
    become('busy', 'busy');
    service.dispose();
    become('busy', 'busy', 'busy');
    settle();
    expect(written()).toBeNull();
  });

  it('does nothing on Windows', () => {
    Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
    service.start();
    listed('busy', 'busy');
    settle();
    expect(written()).toBeNull();
    expect(service.sessionStart()).toEqual([]);
  });
});

describe.skipIf(brokenOnWindows('no CPU budget: sourcing a C: path from Git Bash is unproven'))(
  'a command in a session with the hook',
  () => {
    /** What Claude Code does: the hook once, its file before each command. */
    const session = () => {
      const envFile = path.join(dir, 'env.sh');
      for (const { command } of service.sessionStart()) {
        execFileSync('sh', ['-c', command], { env: { ...process.env, CLAUDE_ENV_FILE: envFile } });
      }
      return () =>
        execFileSync('sh', ['-c', `. "$0"; printf '[%s]' "$DASH_CPU_BUDGET"`, envFile], {
          encoding: 'utf8',
          env: { PATH: '/usr/bin:/bin' },
        });
    };

    it('sees the budget as it is now, not as it was when the session started', () => {
      service.start();
      listed();
      const command = session();
      expect(command()).toBe('[12]');
      become('busy', 'busy');
      settle();
      expect(command()).toBe('[6]');
    });

    it('still runs without the file', () => {
      expect(session()()).toBe('[]');
    });
  },
);
