import { beforeEach, expect, it, vi } from 'vitest';
import type { InvokeChannel } from '@shared/ipc/contracts';

/* What a session no task owns is named by, across IPC: its config folder and its job id. */

const m = vi.hoisted(() => ({
  homes: [{ dir: null }, { dir: '/srv/second' }],
  supervisor: { stop: vi.fn(async () => {}), remove: vi.fn(async () => {}) },
  sessions: { attachForeign: vi.fn(async () => ({ id: 'pty' })) },
  ptys: { kill: vi.fn(async (_id: string) => {}) },
  adoptSession: vi.fn(async () => ({ id: 't1' })),
}));
vi.mock('electron', () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() } }));
vi.mock('@main/db', () => ({ databaseService: {} }));
vi.mock('@main/services/claude', () => ({ claudeHomes: () => m.homes }));
vi.mock('@main/services/session', () => ({
  ptyRegistry: m.ptys,
  supervisorService: m.supervisor,
  taskSessionService: m.sessions,
}));
vi.mock('@main/services/tasks', () => ({ adoptSession: m.adoptSession }));

import { ipcMain } from 'electron';
import { registerSessionIpc } from '../sessionIpc';

registerSessionIpc();
const handlers = new Map(vi.mocked(ipcMain.handle).mock.calls);
const invoke = (channel: InvokeChannel, ...args: unknown[]): Promise<unknown> =>
  Promise.resolve(handlers.get(channel)!({ sender: 'page' } as never, ...args));

const second = { home: '/srv/second', jobId: 'aaaa1111' };
const job = { home: m.homes[1], id: 'aaaa1111' };

beforeEach(() => vi.clearAllMocks());

it('stops, removes and attaches the job of the home the row names', async () => {
  await invoke('session:stop', second);
  expect(m.supervisor.stop).toHaveBeenCalledWith(job);
  expect(m.ptys.kill).toHaveBeenCalledWith('session:aaaa1111:/srv/second');
  await invoke('session:remove', second);
  expect(m.supervisor.remove).toHaveBeenCalledWith(job);
  const pane = { cwd: '/wt', cols: 80, rows: 24 };
  await invoke('session:attach', { ...second, ...pane });
  expect(m.sessions.attachForeign).toHaveBeenCalledWith({ ...pane, job, sender: 'page' });
});

it('refuses a home Dash lists no sessions of, before anything is stopped', async () => {
  const refused = await invoke('session:stop', { ...second, home: '/etc' });
  expect(refused).toMatchObject({ success: false, code: 'NOT_FOUND' });
  expect(m.ptys.kill).not.toHaveBeenCalled();
  expect(m.supervisor.stop).not.toHaveBeenCalled();
});
