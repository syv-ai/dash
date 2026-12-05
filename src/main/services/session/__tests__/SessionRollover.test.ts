import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'events';

const sup = vi.hoisted(() => ({ rows: [] as unknown[], emitter: null as EventEmitter | null }));
vi.mock('../SupervisorService', async () => {
  const { EventEmitter } = await import('events');
  const emitter = new EventEmitter();
  sup.emitter = emitter;
  return {
    supervisorService: Object.assign(emitter, { getSessions: () => sup.rows }),
  };
});

type Row = { id: string; jobId: string; shelved: boolean; settingsGeneration: number };
const db = vi.hoisted(() => ({ tasks: [] as Row[] }));
vi.mock('@main/db', () => ({
  DatabaseService: {
    getTasksWithSessions: () => db.tasks,
    setTaskSettingsGeneration: (id: string, generation: number) => {
      db.tasks.find((t) => t.id === id)!.settingsGeneration = generation;
    },
  },
}));

const pty = vi.hoisted(() => ({
  reloadTaskSession: vi.fn(async (_taskId: string) => {}),
  refreshTaskSettings: vi.fn((_taskId: string) => true),
}));
vi.mock('../ptyManager', () => pty);
vi.mock('../taskSettings', () => ({ TASK_SETTINGS_GENERATION: 1 }));

import { sessionRollover } from '../SessionRollover';

const task = (id: string, over: Partial<Row> = {}): Row => ({
  id,
  jobId: `job-${id}`,
  shelved: false,
  settingsGeneration: 0,
  ...over,
});
const listed = (rows: unknown[]) => sup.emitter!.emit('sessions', rows);
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

beforeEach(() => {
  sessionRollover.stop();
  db.tasks = [];
  sup.rows = [];
  pty.reloadTaskSession.mockReset().mockResolvedValue(undefined);
  pty.refreshTaskSettings.mockReset().mockReturnValue(true);
  sessionRollover.start();
});

describe('sessionRollover', () => {
  it('reloads a job on an older settings file once a listing shows it between turns', async () => {
    db.tasks = [task('a')];
    listed([{ id: 'job-a', pid: 1, status: 'busy' }]);
    await settle();
    expect(pty.reloadTaskSession).not.toHaveBeenCalled();
    listed([{ id: 'job-a', pid: 1, status: 'waiting' }]);
    await settle();
    expect(pty.reloadTaskSession).not.toHaveBeenCalled();
    listed([{ id: 'job-a', pid: 1, status: 'idle' }]);
    await settle();
    expect(pty.reloadTaskSession.mock.calls).toEqual([['a']]);
  });

  it('leaves a job on the current file, a shelved task and a job no longer listed', async () => {
    db.tasks = [
      task('current', { settingsGeneration: 1 }),
      task('shelved', { shelved: true }),
      task('gone'),
    ];
    listed([
      { id: 'job-current', pid: 1, status: 'idle' },
      { id: 'job-shelved', pid: 2, status: 'idle' },
    ]);
    await settle();
    expect(pty.reloadTaskSession).not.toHaveBeenCalled();
    expect(pty.refreshTaskSettings).not.toHaveBeenCalled();
  });

  it("rewrites a sleeping job's file instead of waking it: its wake reads it", async () => {
    db.tasks = [task('asleep')];
    listed([{ id: 'job-asleep', state: 'stopped' }]);
    await settle();
    expect(pty.reloadTaskSession).not.toHaveBeenCalled();
    expect(pty.refreshTaskSettings.mock.calls).toEqual([['asleep']]);
    expect(db.tasks[0]!.settingsGeneration).toBe(1);
  });

  it('waits for a job that is starting: it may have read the file as it was', async () => {
    db.tasks = [task('starting')];
    listed([{ id: 'job-starting', status: 'idle' }]);
    await settle();
    expect(pty.reloadTaskSession).not.toHaveBeenCalled();
    expect(db.tasks[0]!.settingsGeneration).toBe(0);
    listed([{ id: 'job-starting', pid: 9, status: 'idle' }]);
    await settle();
    expect(pty.reloadTaskSession.mock.calls).toEqual([['starting']]);
  });

  it('keeps a sleeping job behind while its file cannot be written', async () => {
    pty.refreshTaskSettings.mockReturnValue(false);
    db.tasks = [task('asleep')];
    listed([{ id: 'job-asleep', state: 'stopped' }]);
    expect(db.tasks[0]!.settingsGeneration).toBe(0);
  });

  it('reloads one job at a time, and the ones already listed when it starts', async () => {
    sessionRollover.stop();
    db.tasks = [task('a'), task('b')];
    sup.rows = [
      { id: 'job-a', pid: 1, status: 'idle' },
      { id: 'job-b', pid: 2, status: 'idle' },
    ];
    let release!: () => void;
    pty.reloadTaskSession.mockImplementationOnce(() => new Promise<void>((r) => (release = r)));
    sessionRollover.start();
    await settle();
    expect(pty.reloadTaskSession.mock.calls).toEqual([['a']]);
    release();
    await settle();
    expect(pty.reloadTaskSession.mock.calls).toEqual([['a'], ['b']]);
  });

  it('tries a job whose reload failed once per run, and one a turn got ahead of again', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    db.tasks = [task('fails'), task('raced')];
    pty.reloadTaskSession.mockImplementation(async (id) => {
      if (id === 'fails') throw new Error('respawn failed');
    });
    const rows = [
      { id: 'job-fails', pid: 1, status: 'idle' },
      { id: 'job-raced', pid: 2, status: 'idle' },
    ];
    listed(rows);
    await settle();
    listed(rows);
    await settle();
    // 'raced' came back without a reload (still generation 0), so it goes again.
    expect(pty.reloadTaskSession.mock.calls.map(([id]) => id)).toEqual(['fails', 'raced', 'raced']);
  });
});
