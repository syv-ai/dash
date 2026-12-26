import { beforeEach, expect, it, vi } from 'vitest';
import type { InvokeChannel } from '@shared/ipc/contracts';

/* What a session no task owns is named by, across IPC: its account and its job id. */

const m = vi.hoisted(() => ({
  home: { id: 'second', dir: '/srv/second' },
  supervisor: { stop: vi.fn(async () => {}), remove: vi.fn(async () => {}) },
  sessions: { attachForeign: vi.fn(async () => ({ id: 'pty' })) },
  ptys: { kill: vi.fn(async (_id: string) => {}) },
  adoptSession: vi.fn(async () => ({ id: 't1' })),
}));
vi.mock('electron', () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() } }));
vi.mock('@main/db', () => ({ databaseService: {} }));
vi.mock('@main/services/claude', () => ({
  accountsService: { home: (id: string) => (id === m.home.id ? m.home : undefined) },
}));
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

const second = { home: 'second', jobId: 'aaaa1111' };
const job = { home: m.home, id: 'aaaa1111' };

beforeEach(() => vi.clearAllMocks());

it('stops, removes and attaches the job of the account the row names', async () => {
  await invoke('session:stop', second);
  expect(m.supervisor.stop).toHaveBeenCalledWith(job);
  expect(m.ptys.kill).toHaveBeenCalledWith('session:aaaa1111:second');
  await invoke('session:remove', second);
  expect(m.supervisor.remove).toHaveBeenCalledWith(job);
  const pane = { cwd: '/wt', cols: 80, rows: 24 };
  await invoke('session:attach', { ...second, ...pane });
  expect(m.sessions.attachForeign).toHaveBeenCalledWith({ ...pane, job, sender: 'page' });
});

it('refuses an account Dash does not have, before anything is stopped', async () => {
  const refused = await invoke('session:stop', { ...second, home: 'gone' });
  expect(refused).toMatchObject({ success: false, code: 'NOT_FOUND' });
  expect(m.ptys.kill).not.toHaveBeenCalled();
  expect(m.supervisor.stop).not.toHaveBeenCalled();
});
