import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { execFileSync } from 'child_process';
import { EventEmitter } from 'events';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { ActivityInfo, ActivityState } from '@shared/activity';

vi.mock('electron', () => ({ app: {}, BrowserWindow: { getAllWindows: () => [] } }));

import type { ActivityEventMap } from '../ActivityMonitor';
import { CpuBudgetService } from '../CpuBudgetService';

const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;

let dir: string;
let file: string;
let events: EventEmitter<ActivityEventMap>;
let activity: Record<string, ActivityInfo>;
let service: CpuBudgetService;

beforeEach(() => {
  vi.useFakeTimers();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "dash's budget-"));
  file = path.join(dir, 'session-env', 'cpu-budget.sh');
  events = new EventEmitter();
  activity = {};
  service = new CpuBudgetService({
    events,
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

const settle = () => vi.advanceTimersByTime(1000);

/** The budget written since the last call, or null when nothing was. */
function written(): string | null {
  if (!fs.existsSync(file)) return null;
  const text = fs.readFileSync(file, 'utf8');
  fs.rmSync(file);
  return /DASH_CPU_BUDGET=(\d+)/.exec(text)![1]!;
}

describe('CpuBudgetService', () => {
  it('writes the budget at start, before any change', () => {
    activity = { a: { state: 'busy' }, b: { state: 'busy' } };
    service.start();
    expect(written()).toBe('6');
  });

  it('follows the working tasks, and counts only those', () => {
    service.start();
    expect(written()).toBe('12');
    become('busy', 'busy', 'busy', 'idle', 'waiting', 'stopped', 'error');
    settle();
    expect(written()).toBe('4');
    become('busy', 'idle');
    settle();
    expect(written()).toBe('12');
  });

  it('writes a burst of changes once, as it ended', () => {
    service.start();
    written();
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
    service.start();
    written();
    become('busy');
    settle();
    expect(written()).toBeNull();
  });

  it('writes nothing after dispose, a pending change included', () => {
    service.start();
    written();
    become('busy', 'busy');
    service.dispose();
    become('busy', 'busy', 'busy');
    settle();
    expect(written()).toBeNull();
  });

  it('does nothing on Windows', () => {
    Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
    service.start();
    become('busy', 'busy');
    settle();
    expect(written()).toBeNull();
    expect(service.sessionStart()).toEqual([]);
  });
});

describe('a command in a session with the hook', () => {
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
    const command = session();
    expect(command()).toBe('[12]');
    become('busy', 'busy');
    settle();
    expect(command()).toBe('[6]');
  });

  it('still runs without the file', () => {
    expect(session()()).toBe('[]');
  });
});
