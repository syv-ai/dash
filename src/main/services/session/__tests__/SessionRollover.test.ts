import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'events';

const sup = vi.hoisted(() => ({ rows: [] as object[], emitter: null as EventEmitter | null }));
const inDefaultHome = vi.hoisted(
  () => (rows: object[]) => rows.map((row) => ({ home: 'default', ...row })),
);
vi.mock('../SupervisorService', async () => {
  const { EventEmitter } = await import('events');
  const emitter = new EventEmitter();
  sup.emitter = emitter;
  return {
    supervisorService: Object.assign(emitter, { getSessions: () => inDefaultHome(sup.rows) }),
  };
});

type Row = { id: string; jobId: string; shelved: boolean; settingsGeneration: number };
const db = vi.hoisted(() => ({ tasks: [] as Row[] }));
vi.mock('@main/db', () => ({
  databaseService: {
    getTasksWithSessions: () => db.tasks,
  },
}));

const sessions = vi.hoisted(() => ({
  reload: vi.fn(async (_taskId: string) => {}),
  refreshSettings: vi.fn((_taskId: string) => true),
  prepareConversations: vi.fn(async () => {}),
  isOnCurrentSettings: (taskId: string) =>
    db.tasks.find((t) => t.id === taskId)!.settingsGeneration >= 1,
  noteCurrentSettings: (taskId: string) => {
    db.tasks.find((t) => t.id === taskId)!.settingsGeneration = 1;
  },
}));
vi.mock('../TaskSessionService', () => ({ taskSessionService: sessions }));

import { sessionRollover } from '../SessionRollover';

const task = (id: string, over: Partial<Row> = {}): Row => ({
  id,
  jobId: `job-${id}`,
  shelved: false,
  settingsGeneration: 0,
  ...over,
});
const listed = (rows: object[]) => sup.emitter!.emit('sessions', inDefaultHome(rows));
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

beforeEach(() => {
  sessionRollover.stop();
  db.tasks = [];
  sup.rows = [];
  sessions.reload.mockReset().mockResolvedValue(undefined);
  sessions.refreshSettings.mockReset().mockReturnValue(true);
  sessionRollover.start();
});

describe('sessionRollover', () => {
  it('reloads a job on an older settings file once a listing shows it between turns', async () => {
    db.tasks = [task('a')];
    listed([{ id: 'job-a', pid: 1, status: 'busy' }]);
    await settle();
    expect(sessions.reload).not.toHaveBeenCalled();
    listed([{ id: 'job-a', pid: 1, status: 'waiting' }]);
    await settle();
    expect(sessions.reload).not.toHaveBeenCalled();
    listed([{ id: 'job-a', pid: 1, status: 'idle' }]);
    await settle();
    expect(sessions.reload.mock.calls).toEqual([['a']]);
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
    expect(sessions.reload).not.toHaveBeenCalled();
    expect(sessions.refreshSettings).not.toHaveBeenCalled();
  });

  it("rewrites a sleeping job's file instead of waking it: its wake reads it", async () => {
    db.tasks = [task('asleep')];
    listed([{ id: 'job-asleep', state: 'stopped' }]);
    await settle();
    expect(sessions.reload).not.toHaveBeenCalled();
    expect(sessions.refreshSettings.mock.calls).toEqual([['asleep']]);
    expect(db.tasks[0]!.settingsGeneration).toBe(1);
  });

  it("readies the conversations a changed setting asks for before a sleeping job's file is written", async () => {
    db.tasks = [task('asleep')];
    sup.rows = [{ id: 'job-asleep', state: 'stopped' }];
    let ready!: () => void;
    sessions.prepareConversations.mockReturnValueOnce(new Promise((r) => (ready = r)));
    const checked = sessionRollover.check();
    await settle();
    expect(sessions.refreshSettings).not.toHaveBeenCalled();
    ready();
    await checked;
    expect(sessions.refreshSettings.mock.calls).toEqual([['asleep']]);
  });

  it('waits for a job that is starting: it may have read the file as it was', async () => {
    db.tasks = [task('starting')];
    listed([{ id: 'job-starting', status: 'idle' }]);
    await settle();
    expect(sessions.reload).not.toHaveBeenCalled();
    expect(db.tasks[0]!.settingsGeneration).toBe(0);
    listed([{ id: 'job-starting', pid: 9, status: 'idle' }]);
    await settle();
    expect(sessions.reload.mock.calls).toEqual([['starting']]);
  });

  it('keeps a sleeping job behind while its file cannot be written', async () => {
    sessions.refreshSettings.mockReturnValue(false);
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
    sessions.reload.mockImplementationOnce(() => new Promise<void>((r) => (release = r)));
    sessionRollover.start();
    await settle();
    expect(sessions.reload.mock.calls).toEqual([['a']]);
    release();
    await settle();
    expect(sessions.reload.mock.calls).toEqual([['a'], ['b']]);
  });

  it('tries a job whose reload failed once per run, and one a turn got ahead of again', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    db.tasks = [task('fails'), task('raced')];
    sessions.reload.mockImplementation(async (id) => {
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
    expect(sessions.reload.mock.calls.map(([id]) => id)).toEqual(['fails', 'raced', 'raced']);
  });
});
