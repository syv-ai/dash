import * as net from 'net';
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';

// Every endpoint over the real HTTP path: its answer and the calls it makes to the ports.
vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/dash-hookserver-routes-test', getLocale: () => 'en-US' },
  BrowserWindow: { getAllWindows: () => [] },
  Notification: class {
    static isSupported = () => false;
  },
}));

import { setFaultSink } from '@shared/caught';
import { databaseService } from '@main/db';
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
    mod: base.mod,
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
    ['permission-request', { tool_name: 'Bash' }, ['activity.openPermissionPrompt']],
    ['elicitation', {}, ['activity.openElicitation']],
    ['elicitation-result', {}, ['activity.answerElicitation']],
    ['context', {}, []],
    ['tool-start', { tool_name: 'Bash' }, ['activity.setToolStart']],
    ['tool-start', { tool_name: 'AskUserQuestion' }, ['activity.setWaitingForPermission']],
    ['tool-start', { tool_name: 'Bash', ...subagent }, ['activity.noteSubagentHook']],
    ['tool-end', { tool_name: 'Bash' }, ['noteToolEnd', 'activity.setToolEnd']],
    ['tool-end', { tool_name: 'AskUserQuestion' }, ['noteToolEnd', 'activity.answerQuestion']],
    ['tool-end', { tool_name: 'Bash', ...subagent }, ['noteToolEnd', 'activity.setToolEnd']],
    [
      'tool-failure',
      { tool_name: 'Bash', error: 'Exit code 1' },
      ['noteToolEnd', 'activity.setToolEnd'],
    ],
    ['tool-failure', { tool_name: 'AskUserQuestion' }, ['noteToolEnd', 'activity.answerQuestion']],
    ['tool-failure', { tool_name: 'AskUserQuestion', is_interrupt: true }, ['noteToolEnd']],
    ['tool-batch', { tool_calls: [] }, ['activity.endToolBatch']],
    ['interrupt', { source: 'user', reason: 'permission_denied' }, ['activity.interruptTurn']],
    ['interrupt', { source: 'user', reason: 'stop', ...subagent }, ['activity.noteSubagentHook']],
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

  it('answers a prompt with the name of a task renamed since, and nothing once the session has it', async () => {
    vi.spyOn(databaseService, 'getTask').mockReturnValue({ name: 'Ny "titel"' } as never);
    const answer = async (session_title?: string) =>
      (await post('/hook/busy', JSON.stringify({ prompt: 'go', session_title }))).text();
    expect(JSON.parse(await answer('old'))).toEqual({
      hookSpecificOutput: { hookEventName: 'UserPromptSubmit', sessionTitle: 'Ny "titel"' },
    });
    expect(await answer('Ny "titel"')).toBe('');
  });

  it("tells the ports a finished tool call, a subagent's too, and a port that throws costs nothing", async () => {
    const noteToolEnd = vi.fn<HookPorts['noteToolEnd']>(() => {
      throw new Error('boom');
    });
    hookServer.connect({ ...recordingPorts(), noteToolEnd });
    vi.spyOn(console, 'error').mockImplementation(() => {});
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
    expect(calls).toEqual(['activity.setToolEnd']);
  });

  it('tells the activity which call a prompt, an end and a batch are, and which turn runs and who interrupted it', async () => {
    const activity = noopHookPorts().activity;
    const spies = {
      openPermissionPrompt: vi.spyOn(activity, 'openPermissionPrompt'),
      setToolEnd: vi.spyOn(activity, 'setToolEnd'),
      endToolBatch: vi.spyOn(activity, 'endToolBatch'),
      setBusy: vi.spyOn(activity, 'setBusy'),
      endTurn: vi.spyOn(activity, 'endTurn'),
      interruptTurn: vi.spyOn(activity, 'interruptTurn'),
    };
    hookServer.connect({ ...recordingPorts(), activity });
    const touch = { tool_name: 'Bash', tool_input: { command: 'touch x' } };
    await post('/hook/busy', JSON.stringify({ prompt: 'go', prompt_id: 'p1' }));
    await post('/hook/stop', JSON.stringify({ background_tasks: [], prompt_id: 'p1' }));
    await post('/hook/session-start', JSON.stringify({ source: 'compact', prompt_id: 'p1' }));
    const report = '<task-notification>\n<task-id>a1</task-id>';
    await post('/hook/busy', JSON.stringify({ prompt: report, prompt_id: 'p2' }));
    await post(
      '/hook/permission-request',
      JSON.stringify(touch),
      '?ptyId=t1&answers=1&interrupts=1',
    );
    await post('/hook/permission-request', JSON.stringify({ ...touch, ...subagent }));
    await post('/hook/tool-failure', JSON.stringify({ ...touch, error: 'Exit code 1\nno' }));
    await post('/hook/tool-batch', JSON.stringify({ tool_calls: [], ...subagent }));
    await post(
      '/hook/interrupt',
      JSON.stringify({ source: 'user', reason: 'permission_denied', prompt_id: 'p1' }),
    );
    await post('/hook/interrupt', JSON.stringify({ source: 'system', reason: 'other' }));
    await settle();
    const call = { toolName: 'Bash', toolInput: { command: 'touch x' } };
    expect(spies.openPermissionPrompt.mock.calls).toEqual([
      ['t1', call, { answersReported: true, interruptsReported: true }],
      ['t1', { ...call, agentId: 'a1' }, { answersReported: false, interruptsReported: false }],
    ]);
    expect(spies.setToolEnd.mock.calls).toEqual([['t1', call]]);
    expect(spies.endToolBatch.mock.calls).toEqual([['t1', 'a1']]);
    expect(spies.setBusy.mock.calls).toEqual([
      ['t1', { selfStarted: false, turn: 'p1', reported: [] }],
      ['t1', { selfStarted: true, turn: 'p2', reported: ['a1'] }],
    ]);
    // A reset's turn may run on, so only a Stop names the turn it ended.
    expect(spies.endTurn.mock.calls).toEqual([['t1', [], 'p1'], ['t1']]);
    expect(spies.interruptTurn.mock.calls).toEqual([
      ['t1', { byUser: true, denied: true, turn: 'p1' }],
      ['t1', { byUser: false, denied: false }],
    ]);
  });

  it("tells the ports a failed call with its error text, where a shell command's output is", async () => {
    const noteToolEnd = vi.fn<HookPorts['noteToolEnd']>();
    hookServer.connect({ ...recordingPorts(), noteToolEnd });
    const call = {
      tool_name: 'Bash',
      tool_input: { command: 'gh pr create --fill && gh pr checks --watch' },
      tool_use_id: 'toolu_1',
      error: 'Exit code 1\nhttps://github.com/o/r/pull/12',
      is_interrupt: false,
    };
    const res = await post('/hook/tool-failure', JSON.stringify(call));
    await settle();
    expect(res.status).toBe(200);
    expect(noteToolEnd).toHaveBeenCalledWith('t1', {
      name: 'Bash',
      input: call.tool_input,
      response: call.error,
    });
  });

  it("tells the activity an MCP call's server, and the server an elicitation and its answers name", async () => {
    const activity = noopHookPorts().activity;
    const spies = {
      openPermissionPrompt: vi.spyOn(activity, 'openPermissionPrompt'),
      openElicitation: vi.spyOn(activity, 'openElicitation'),
      answerElicitation: vi.spyOn(activity, 'answerElicitation'),
      resumeFromWait: vi.spyOn(activity, 'resumeFromWait'),
    };
    hookServer.connect({ ...recordingPorts(), activity });
    // The payloads' shapes as Claude Code 2.1.354 posted them.
    const ask = {
      tool_name: 'mcp__probe__ask',
      tool_input: {},
      mcp_server: { name: 'probe', source: 'dynamic' },
    };
    await post('/hook/permission-request', JSON.stringify(ask), '?ptyId=t1&answers=1');
    await post(
      '/hook/elicitation',
      JSON.stringify({ mcp_server_name: 'probe', message: 'a name', mode: 'form' }),
      '?ptyId=t1&answers=1',
    );
    await post('/hook/elicitation', JSON.stringify({ mcp_server_name: 'old', message: 'm' }));
    await post(
      '/hook/elicitation-result',
      JSON.stringify({ mcp_server_name: 'probe', action: 'accept', ...subagent }),
    );
    await post(
      '/hook/notification',
      JSON.stringify({
        notification_type: 'elicitation_response',
        message: 'Elicitation response for server "probe": accept',
      }),
    );
    await settle();
    expect(spies.openPermissionPrompt.mock.calls).toEqual([
      [
        't1',
        { toolName: 'mcp__probe__ask', toolInput: {}, mcpServer: 'probe' },
        { answersReported: true, interruptsReported: false },
      ],
    ]);
    expect(spies.openElicitation.mock.calls).toEqual([
      ['t1', { server: 'probe' }, { answersReported: true }],
      ['t1', { server: 'old' }, { answersReported: false }],
    ]);
    expect(spies.answerElicitation.mock.calls).toEqual([
      ['t1', { server: 'probe', agentId: 'a1' }],
    ]);
    expect(spies.resumeFromWait.mock.calls).toEqual([['t1', 'probe']]);
  });

  it('a port that fails later costs nothing either', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const faults = vi.fn();
    setFaultSink(faults);
    hookServer.connect({
      ...recordingPorts(),
      noteToolEnd: () => Promise.reject(new Error('later')),
    });
    const res = await post('/hook/tool-end', JSON.stringify({ tool_name: 'Bash' }));
    await settle();
    process.off('unhandledRejection', unhandled);
    expect(res.status).toBe(200);
    expect(calls).toEqual(['activity.setToolEnd']);
    expect(faults).toHaveBeenCalledWith('hookServer.noteToolEnd', expect.any(Error));
    setFaultSink(null);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('answers 500 for a hook it could not handle, and reports it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const faults = vi.fn();
    setFaultSink(faults);
    const ports = recordingPorts();
    const setBusy = () => {
      throw new TypeError('a bug');
    };
    hookServer.connect({ ...ports, activity: { ...ports.activity, setBusy } });
    expect((await post('/hook/busy', '{}')).status).toBe(500);
    expect(faults.mock.calls).toEqual([['hookServer.callback', expect.any(TypeError)]]);
    setFaultSink(null);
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
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect((await post('/hook/stop', 'not json')).status).toBe(400);
    expect((await post('/hook/stop', '[]')).status).toBe(400);
    expect(calls).toEqual([]);
  });
});

describe('HookServer with a large body', () => {
  it('ends the tool of a PostToolUse with long output', async () => {
    const body = JSON.stringify({
      tool_name: 'Write',
      tool_input: {},
      tool_response: { content: 'x'.repeat(200_000) },
    });
    const res = await post('/hook/tool-end', body);
    expect(res.status).toBe(200);
    expect(calls).toEqual(['noteToolEnd', 'activity.setToolEnd']);
  });

  // 2.1.354: a Read of a 1.47 MB PNG costs its batch 592 KB of base64.
  it('ends a batch of many image reads, past the limit of a single call', async () => {
    const image = { type: 'base64', media_type: 'image/png', data: 'A'.repeat(592_000) };
    const read = {
      tool_name: 'Read',
      tool_input: { file_path: '/shot.png' },
      tool_response: [{ type: 'image', source: image }],
    };
    const res = await post(
      '/hook/tool-batch',
      JSON.stringify({ tool_calls: Array.from({ length: 15 }, () => read) }),
    );
    expect(res.status).toBe(200);
    expect(calls).toEqual(['activity.endToolBatch']);
  });

  /** What the server answers a raw request, read until it closes the connection. */
  const rawAnswer = (head: string, body: string | Buffer, endpoint = 'tool-end') =>
    new Promise<string>((resolve) => {
      const socket = net.connect(port, '127.0.0.1');
      let answer = '';
      socket.on('data', (d: Buffer) => (answer += d.toString()));
      socket.on('error', () => {});
      socket.on('close', () => resolve(answer));
      socket.write(`POST /hook/${endpoint}?ptyId=t1 HTTP/1.1\r\nHost: x\r\n${head}\r\n`);
      socket.write(body);
    });

  it('refuses a body declared over the limit at once, closing without reading the rest', async () => {
    const answer = await rawAnswer(`Content-Length: ${100 * 1024 * 1024}\r\n`, '{');
    expect(answer).toMatch(/^HTTP\/1\.1 413 /);
    expect(answer).toMatch(/\r\nConnection: close\r\n/i);
    expect(calls).toEqual([]);
  }, 2_000);

  it('refuses a batch declared over its own, larger limit', async () => {
    const answer = await rawAnswer(`Content-Length: ${33 * 1024 * 1024}\r\n`, '{', 'tool-batch');
    expect(answer).toMatch(/^HTTP\/1\.1 413 /);
    expect(calls).toEqual([]);
  }, 2_000);

  // A guard on the streamed path, which a Content-Length never reaches.
  it('cuts off a chunked body once it passes the limit, running no route', async () => {
    const chunk = Buffer.alloc(9 * 1024 * 1024, 'x');
    // The 413 is written, but closing on bytes still unread resets the
    // connection, which can discard it before the client reads it.
    await rawAnswer(
      'Transfer-Encoding: chunked\r\n',
      Buffer.concat([Buffer.from(`${chunk.length.toString(16)}\r\n`), chunk]),
    );
    expect(calls).toEqual([]);
  }, 2_000);
});
