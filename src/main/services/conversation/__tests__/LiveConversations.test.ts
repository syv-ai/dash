import { beforeEach, expect, it, vi } from 'vitest';
import { jobKey } from '@shared/supervisor';
import type { LiveBlockUpdate, LivePost, LiveUpdate } from '@shared/conversation/live';

const h = vi.hoisted(() => ({
  onSessions: () => {},
  rows: [] as { home: string; id: string; pid?: number }[],
  jobId: 'job-1',
}));
vi.mock('@main/services/session', () => ({
  isJobRunning: (row: { pid?: number }) => row.pid !== undefined,
  supervisorService: {
    getSessions: () => h.rows,
    on: (_event: string, heard: () => void) => (h.onSessions = heard),
  },
}));
vi.mock('@main/services/claude', () => ({
  jobOf: (task: { jobId: string; sessionHome: string }) => ({
    home: { id: task.sessionHome },
    id: task.jobId,
  }),
  keyOf: (job: { home: { id: string }; id: string }) =>
    jobKey({ home: job.home.id, jobId: job.id }),
}));
vi.mock('@main/db', () => ({
  databaseService: { getTask: () => ({ id: 't1', jobId: h.jobId, sessionHome: 'work' }) },
}));

import { LiveConversations } from '../LiveConversations';

const block = (from: number, text: string): LiveBlockUpdate => ({
  ...{ id: 1, kind: 'text', name: null, callId: null, row: null },
  ...{ from, text },
});
const update = (...blocks: LiveBlockUpdate[]): LiveUpdate => ({ blocks, agents: [], scripts: [] });
const post = (...blocks: LiveBlockUpdate[]): LivePost => ({ ...update(...blocks), recorded: 1 });

const RUNNING = { home: 'work', id: 'job-1', pid: 7 };

let live: LiveConversations;
beforeEach(() => {
  h.jobId = 'job-1';
  h.rows = [{ home: 'default', id: 'job-1' }, RUNNING];
  live = new LiveConversations();
});

it('gives a task opened in the middle of a reply all of it, then each piece', () => {
  expect(live.take('t1', post(block(0, 'Hel')))).toEqual({ isTaken: true, isWatched: false });
  const heard = vi.fn();
  const stop = live.follow('t1', heard);
  expect(live.take('t1', post(block(3, 'lo')))).toEqual({ isTaken: true, isWatched: true });
  expect(heard.mock.calls).toEqual([[update(block(0, 'Hel'))], [update(block(3, 'lo'))]]);
  stop();
  expect(live.take('t1', post(block(5, '!'))).isWatched).toBe(false);
  expect(heard).toHaveBeenCalledTimes(2);
});

it("keeps what the session said it has, through posts without it, and none of its next job's", () => {
  expect(live.commandsOf('t1')).toBeNull();
  const commands = [{ name: 'model', description: 'Switch model', source: 'builtin' as const }];
  live.take('t1', { ...post(), commands });
  live.take('t1', post());
  expect(live.commandsOf('t1')).toEqual(commands);
  h.jobId = 'job-2';
  expect(live.commandsOf('t1')).toBeNull();
});

it('keeps nothing of a deleted task', () => {
  live.take('t1', { ...post(block(0, 'Hel')), commands: [] });
  live.forget('t1');
  expect(live.commandsOf('t1')).toBeNull();
  const heard = vi.fn();
  live.follow('t1', heard);
  expect(heard).toHaveBeenCalledExactlyOnceWith(update());
});

it('asks for the whole of a reply whose beginning it never had, and shows none of it until then', () => {
  const heard = vi.fn();
  live.follow('t1', heard);
  heard.mockClear();
  expect(live.take('t1', post(block(3, 'lo'))).isTaken).toBe(false);
  expect(heard).not.toHaveBeenCalled();
});

it('ends the reply of a session that was killed, not of one that runs', () => {
  const heard = vi.fn();
  live.follow('t1', heard);
  live.take('t1', post(block(0, 'Hel')));
  heard.mockClear();
  h.onSessions();
  expect(heard).not.toHaveBeenCalled();
  h.rows = [{ home: 'work', id: 'job-1' }];
  h.onSessions();
  expect(heard).toHaveBeenCalledWith(update());
});

it('ends the reply of a session another took the place of, which may never say so', () => {
  const heard = vi.fn();
  live.follow('t1', heard);
  live.take('t1', post(block(0, 'Hel')));
  heard.mockClear();
  h.jobId = 'job-2';
  h.rows = [{ ...RUNNING, id: 'job-2' }];
  h.onSessions();
  expect(heard).toHaveBeenCalledWith(update());
  live.take('t1', post(block(0, 'New')));
  heard.mockClear();
  h.onSessions();
  expect(heard).not.toHaveBeenCalled();
});

it('has the transcript read once what was recorded is written, each time the mod says so', () => {
  vi.useFakeTimers();
  const read = vi.fn();
  const stop = live.onWritten('t1', read);
  const reads = (ms: number) => {
    read.mockClear();
    vi.advanceTimersByTime(ms);
    return read.mock.calls.length;
  };
  live.take('t1', post());
  live.take('t1', post(block(0, 'Hel')));
  expect(reads(200)).toBe(1);
  // Another line comes before the second look, which waits for it.
  live.take('t1', { ...post(block(3, 'lo')), recorded: 2 });
  expect(reads(500)).toBe(1);
  expect(reads(5000)).toBe(1);
  live.take('t2', { ...post(), recorded: 3 });
  expect(reads(5000)).toBe(0);
  live.take('t1', { ...post(), recorded: 4 });
  stop();
  expect(reads(5000)).toBe(0);
  vi.useRealTimers();
});
