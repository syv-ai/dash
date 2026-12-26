import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';

// Real HTTP path through HookServer: what a hook reports to the packages above claude.
vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/dash-hookserver-ports-test', getLocale: () => 'en-US' },
  BrowserWindow: { getAllWindows: () => [] },
  Notification: class {
    static isSupported = () => false;
  },
}));

import { databaseService } from '@main/db';
import { accountsService } from '../AccountsService';
import { hookServer } from '../HookServer';
import type { StoredTask } from '@shared/types';
import { NO_HOOK_PORTS, noopHookPorts, type HookPorts } from '../hookPorts';

let port = 0;
const post = (endpoint: string, body: unknown) =>
  fetch(`http://127.0.0.1:${port}/hook/${endpoint}?ptyId=t1`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
const settle = () => new Promise((r) => setImmediate(r));

describe('HookServer ports', () => {
  beforeAll(async () => {
    port = await hookServer.start();
  });
  afterAll(() => {
    hookServer.connect(noopHookPorts());
    return hookServer.stop();
  });

  it('answers a hook before main.ts connects the ports, saying once they are not wired', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    hookServer.connect(NO_HOOK_PORTS);
    const res = await post('stop', { hook_event_name: 'Stop', session_id: 's' });
    expect(res.status).toBe(200);
    expect(
      error.mock.calls.filter(([m]) => String(m).includes('hookServer is not wired')),
    ).toHaveLength(1);
    error.mockRestore();
  });

  it('a rate-limit StopFailure sets the error, logs the evidence and tells usage of the hit', async () => {
    const usage: HookPorts['usage'] = {
      noteLimits: vi.fn(),
      noteLimitOver: vi.fn(),
      noteRateLimited: vi.fn(() => null),
      limitNotice: vi.fn(() => ({ title: '', body: '' })),
      logLimitEvent: vi.fn(),
    };
    const activity = { ...noopHookPorts().activity, setError: vi.fn() };
    hookServer.connect({ ...noopHookPorts(), activity, usage });
    const res = await post('stop-failure', {
      hook_event_name: 'StopFailure',
      error: 'rate_limit',
      session_id: 's',
    });
    await settle();
    expect(res.status).toBe(200);
    expect(activity.setError).toHaveBeenCalledWith('t1', { type: 'rate_limit' });
    expect(usage.logLimitEvent).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'StopFailure' }),
    );
    expect(vi.mocked(usage.noteRateLimited).mock.calls[0]?.[0]).toBe('t1');
  });

  it("names the task's account in the notice of a limit, where there are several", async () => {
    const accounts = vi.spyOn(databaseService, 'getAccounts');
    accounts.mockReturnValue([{ id: 'work', name: 'Work', configDir: '/c/work' }]);
    vi.spyOn(databaseService, 'getTask').mockReturnValue({
      id: 't1',
      sessionHome: 'work',
    } as StoredTask);
    const { usage } = noopHookPorts();
    const hit = { limit: 'sevenDay' as const, resetsAt: 0, hitAt: 1 };
    const limitNotice = vi.fn(usage.limitNotice);
    hookServer.connect({
      ...noopHookPorts(),
      usage: { ...usage, noteRateLimited: () => hit, limitNotice },
    });
    const named = async () => {
      await post('stop-failure', { hook_event_name: 'StopFailure', error: 'rate_limit' });
      await settle();
      return limitNotice.mock.lastCall?.[2]?.account;
    };
    accountsService.start();
    expect(await named()).toBe('Work');
    accounts.mockReturnValue([]);
    accountsService.start();
    expect(await named()).toBeUndefined();
    vi.restoreAllMocks();
  });

  it('a Stop ends the turn', async () => {
    const activity = {
      ...noopHookPorts().activity,
      endTurn: vi.fn((_ptyId: string, _running?: readonly string[]) => false),
    };
    hookServer.connect({ ...noopHookPorts(), activity });
    await post('stop', { hook_event_name: 'Stop', session_id: 's' });
    await settle();
    expect(activity.endTurn.mock.calls[0]?.[0]).toBe('t1');
  });

  it("notes the session every hook and the statusLine name, as the task's", async () => {
    const noteHookSession = vi.fn();
    hookServer.connect({ ...noopHookPorts(), noteHookSession });
    const payload = { session_id: 's', transcript_path: '/c/projects/-wt/s.jsonl' };
    for (const endpoint of ['busy', 'tool-start', 'context', 'stop']) await post(endpoint, payload);
    await settle();
    expect(noteHookSession.mock.calls).toEqual(
      Array.from({ length: 4 }, () => ['t1', expect.objectContaining(payload)]),
    );
  });
});
