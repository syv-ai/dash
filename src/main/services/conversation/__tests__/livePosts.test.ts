import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const h = vi.hoisted(() => ({ userData: '' }));
vi.mock('electron', () => ({
  app: { getPath: () => h.userData, getLocale: () => 'en-US' },
  BrowserWindow: { getAllWindows: () => [] },
  Notification: class {
    static isSupported = () => false;
  },
}));

import { hookServer, noopHookPorts } from '@main/services/claude';
import { liveConversations } from '../LiveConversations';
import { liveModToken } from '../liveModToken';
import { livePosts } from '../livePosts';

/* What the mod posts, over the real HTTP path. */

const takeLive = vi
  .spyOn(liveConversations, 'take')
  .mockReturnValue({ isTaken: true, isWatched: true });
const noteHookSession = vi.fn();
let port = 0;
beforeAll(async () => {
  h.userData = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-hook-live-'));
  hookServer.connect({
    ...noopHookPorts(),
    mod: livePosts,
    noteHookSession,
    isHookTarget: (id) => id !== 'gone',
  });
  port = await hookServer.start();
});
afterAll(() => {
  hookServer.stop();
  hookServer.connect(noopHookPorts());
  fs.rmSync(h.userData, { recursive: true, force: true });
});
beforeEach(() => void takeLive.mockClear());

const agent = {
  id: 'a1',
  name: null,
  type: 'Explore',
  description: 'Look',
  status: 'running',
  startedAt: 1,
  tokens: 2,
};
const post = (taskId: string, token: string | null, body: unknown) =>
  fetch(`http://127.0.0.1:${port}/mod/live?ptyId=${taskId}`, {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: JSON.stringify(body),
  });

it('takes an update from the task’s own session and answers what became of it', async () => {
  const res = await post('t1', liveModToken('t1'), { blocks: [], agents: [agent], recorded: 1 });
  expect(await res.json()).toEqual({ isTaken: true, isWatched: true });
  expect(takeLive).toHaveBeenCalledWith('t1', {
    blocks: [],
    agents: [agent],
    scripts: [],
    recorded: 1,
  });
  expect(noteHookSession).not.toHaveBeenCalled();
});

it('takes a status Claude Code adds as a subagent that runs', async () => {
  await post('t1', liveModToken('t1'), {
    blocks: [],
    agents: [{ ...agent, status: 'napping' }],
    recorded: 1,
  });
  expect(takeLive).toHaveBeenCalledWith('t1', {
    blocks: [],
    agents: [agent],
    scripts: [],
    recorded: 1,
  });
});

it.each([
  ['no token', 't1', () => null, 401],
  ['another task’s token', 't1', () => liveModToken('t2'), 401],
  ['a task that is gone', 'gone', () => liveModToken('gone'), 401],
  ['another shape', 't1', () => liveModToken('t1'), 400],
])('refuses %s', async (_, taskId, token, status) => {
  const body = status === 400 ? { blocks: 'x' } : { blocks: [], agents: [], recorded: 1 };
  expect((await post(taskId, token(), body)).status).toBe(status);
  expect(takeLive).not.toHaveBeenCalled();
});
