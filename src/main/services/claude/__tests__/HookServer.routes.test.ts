import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';

// Every endpoint over the real HTTP path: its answer and the calls it makes to the ports.
vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/dash-hookserver-routes-test', getLocale: () => 'en-US' },
  BrowserWindow: { getAllWindows: () => [] },
  Notification: class {
    static isSupported = () => false;
  },
}));
vi.mock('@main/db/client', () => ({ getDb: () => ({}) }));

import { hookServer } from '../HookServer';
import { noopHookPorts, type HookPorts } from '../hookPorts';

/** The port calls a request made, as `group.method` (noteHookSession and isHookTarget aside: every hook makes them). */
const calls: string[] = [];

/** Ports that log each call, answering what the no-op ports answer. */
function recordingPorts(): HookPorts {
  const base = noopHookPorts();
  const record = <T extends object>(group: string, target: T): T =>
    Object.fromEntries(
      Object.entries(target).map(([name, fn]) => [
        name,
        (...args: unknown[]) => {
          calls.push(group ? `${group}.${name}` : name);
          return (fn as (...a: unknown[]) => unknown)(...args);
        },
      ]),
    ) as T;
  return {
    ...record('', { setTaskInbox: base.setTaskInbox, noteToolEnd: base.noteToolEnd }),
    noteHookSession: base.noteHookSession,
    isHookTarget: (id) => live(id),
    activity: record('activity', base.activity),
    usage: record('usage', base.usage),
  };
}

let port = 0;
let live = (_id: string) => true;
const post = (path: string, body: string, query = '?ptyId=t1') =>
  fetch(`http://127.0.0.1:${port}${path}${query}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  });
const settle = () => new Promise((r) => setImmediate(r));

beforeAll(async () => {
  port = await hookServer.start();
});
afterAll(() => {
  hookServer.connect(noopHookPorts());
  return hookServer.stop();
});
beforeEach(() => {
  calls.length = 0;
  live = () => true;
  hookServer.connect(recordingPorts());
});
afterEach(() => vi.restoreAllMocks());

const subagent = { agent_id: 'a1', agent_type: 'Explore' };

describe('HookServer routes', () => {
  it.each<[endpoint: string, payload: Record<string, unknown>, ports: string[]]>([
    ['stop', {}, ['activity.endTurn', 'usage.noteLimitOver']],
    ['busy', {}, ['activity.setBusy']],
    [
      'notification',
      { notification_type: 'permission_prompt' },
      ['activity.setWaitingForPermission'],
    ],
    ['notification', { notification_type: 'idle_prompt' }, ['activity.setIdle']],
    [
      'notification',
      { notification_type: 'quota_auto_resume_fired' },
      ['usage.logLimitEvent', 'usage.noteLimitOver', 'activity.setBusy'],
    ],
    ['permission-request', { tool_name: 'Bash' }, ['activity.setWaitingForPermission']],
    ['elicitation', {}, ['activity.setWaitingForPermission']],
    ['elicitation-result', {}, ['activity.resumeFromWait']],
    ['context', {}, []],
    ['tool-start', { tool_name: 'Bash' }, ['activity.setToolStart']],
    ['tool-start', { tool_name: 'AskUserQuestion' }, ['activity.setWaitingForPermission']],
    ['tool-start', { tool_name: 'Bash', ...subagent }, ['activity.noteSubagentHook']],
    ['tool-end', { tool_name: 'Bash' }, ['noteToolEnd', 'activity.setToolEnd']],
    ['tool-end', { tool_name: 'AskUserQuestion' }, ['noteToolEnd', 'activity.setBusy']],
    ['tool-end', { tool_name: 'Bash', ...subagent }, ['noteToolEnd', 'activity.noteSubagentHook']],
    [
      'stop-failure',
      { error: 'rate_limit' },
      ['usage.logLimitEvent', 'activity.setError', 'usage.noteRateLimited'],
    ],
    ['subagent-start', subagent, ['activity.subagentStart']],
    ['subagent-stop', subagent, ['activity.subagentStop']],
    ['compact-start', {}, ['activity.setCompacting']],
    ['compact-start', subagent, []],
    ['compact-end', {}, ['activity.setCompacting']],
    ['session-end', {}, ['activity.setIdle']],
    ['inbox', {}, []],
    ['session-start', {}, ['activity.endTurn']],
  ])(
    '/hook/%s %j answers 200 with an empty body and calls %j',
    async (endpoint, payload, ports) => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const res = await post(`/hook/${endpoint}`, JSON.stringify(payload));
      await settle();
      expect(res.status).toBe(200);
      expect(await res.text()).toBe('');
      expect(calls).toEqual(ports);
    },
  );

  it("tells the ports a finished tool call, a subagent's too, and a port that throws costs nothing", async () => {
    const noteToolEnd = vi.fn<HookPorts['noteToolEnd']>(() => {
      throw new Error('boom');
    });
    hookServer.connect({ ...recordingPorts(), noteToolEnd });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const call = {
      tool_name: 'Bash',
      tool_input: { command: 'gh pr create --fill' },
      tool_response: { stdout: 'https://github.com/o/r/pull/12\n' },
      ...subagent,
    };
    const res = await post('/hook/tool-end', JSON.stringify(call));
    await settle();
    expect(res.status).toBe(200);
    expect(noteToolEnd).toHaveBeenCalledWith('t1', {
      name: 'Bash',
      input: call.tool_input,
      response: call.tool_response,
    });
    expect(calls).toEqual(['activity.noteSubagentHook']);
  });

  it('a port that fails later costs nothing either', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    hookServer.connect({
      ...recordingPorts(),
      noteToolEnd: () => Promise.reject(new Error('later')),
    });
    const res = await post('/hook/tool-end', JSON.stringify({ tool_name: 'Bash' }));
    await settle();
    process.off('unhandledRejection', unhandled);
    expect(res.status).toBe(200);
    expect(calls).toEqual(['activity.setToolEnd']);
    expect(warn).toHaveBeenCalledWith('[HookServer] noteToolEnd failed:', expect.any(Error));
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('refuses what is not a hook', async () => {
    const get = await fetch(`http://127.0.0.1:${port}/hook/stop?ptyId=t1`);
    expect(get.status).toBe(405);
    expect((await post('/hook/stop', '{}', '')).status).toBe(400);
    live = () => false;
    expect((await post('/hook/stop', '{}')).status).toBe(404);
    live = () => true;
    expect((await post('/hook/unknown', '{}')).status).toBe(404);
    expect((await post('/hook/toString', '{}')).status).toBe(404);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await post('/hook/stop', 'not json')).status).toBe(400);
    expect((await post('/hook/stop', '[]')).status).toBe(400);
    const big = await post('/hook/stop', JSON.stringify({ pad: 'x'.repeat(70_000) })).catch(
      () => null,
    );
    // The server destroys the request at the limit: a 413, or the connection reset under it.
    if (big) expect(big.status).toBe(413);
    expect(calls).toEqual([]);
  });
});
