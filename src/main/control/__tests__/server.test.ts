import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';
import { z } from 'zod';
import { setFaultSink } from '@shared/caught';
import { ControlServer } from '../server';
import {
  ControlError,
  createRegistry,
  defineCapability,
  type RegistryHooks,
  type StreamSink,
} from '../registry';
import { initTokens, tokenFor } from '../tokens';
import { controlPaths } from '../paths';
import { fakeLookups, makeProject, makeTask } from './fixtures';

const taskId = '0f8fad5b-d9cb-469f-a165-70867728950e';
const orch = { kind: 'orchestrator' } as const;
const asTask = { kind: 'task', taskId } as const;

let userData: string;
let server: ControlServer;
let port: number;
let orchestratorAllowed: boolean;
let accessAsks: number;
let allowOnAsk: boolean;
/** The running feed.follow stream, while one runs. */
let feed: StreamSink | null;
let feedEnded: boolean;
const onFailure = vi.fn<NonNullable<RegistryHooks['onFailure']>>();

beforeEach(async () => {
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-control-'));
  initTokens(userData);
  const registry = createRegistry(
    fakeLookups(
      [makeProject({ id: 'pA' })],
      [makeTask({ id: taskId, projectId: 'pA', dashAccess: true })],
    ),
    { onFailure: onFailure.mockReset() },
  );
  registry.register(
    defineCapability({
      name: 'echo.say',
      summary: 'Echo the input',
      input: z.object({ text: z.string() }),
      callers: ['orchestrator', 'task'],
      readOnly: true,
      handler: async (ctx, input) => ({ text: input.text, caller: ctx.caller.kind }),
    }),
  );
  registry.register(
    defineCapability({
      name: 'feed.follow',
      summary: 'Stream lines until the client goes',
      input: z.object({ fail: z.boolean().optional() }),
      callers: ['orchestrator', 'task'],
      readOnly: true,
      stream: true,
      handler: async (_ctx, input, stream) => {
        if (input.fail) throw new ControlError(409, 'no feed today');
        feed = stream;
        stream.emit({ n: 0 });
        await new Promise((resolve) => stream.signal.addEventListener('abort', resolve));
        feedEnded = true;
      },
    }),
  );
  registry.register(
    defineCapability({
      name: 'echo.break',
      summary: 'Fail as asked',
      input: z.object({ how: z.enum(['bug', 'refusal', 'refusal of a bug', 'bug later']) }),
      callers: ['orchestrator'],
      readOnly: false,
      stream: true,
      handler: async (_ctx, { how }, stream) => {
        if (how === 'refusal') throw new ControlError(409, 'not now');
        if (how === 'refusal of a bug') {
          throw new ControlError(404, 'none', undefined, { cause: new TypeError('a bug') });
        }
        if (how === 'bug later') stream.emit({ n: 0 });
        throw new TypeError('a bug');
      },
    }),
  );
  feed = null;
  feedEnded = false;
  orchestratorAllowed = true;
  accessAsks = 0;
  allowOnAsk = false;
  server = new ControlServer({
    userDataDir: userData,
    registry,
    isOrchestratorAllowed: () => orchestratorAllowed,
    requestOrchestratorAccess: async () => {
      accessAsks++;
      if (allowOnAsk) orchestratorAllowed = true;
      return orchestratorAllowed;
    },
    build: { version: '0.0.0-test', packaged: true },
    cli: { mainCheckout: () => null },
  });
  port = await server.start();
});

afterEach(async () => {
  await server.stop();
  fs.rmSync(userData, { recursive: true, force: true });
});

function authHeaders(caller: typeof orch | typeof asTask = orch): Record<string, string> {
  return {
    Authorization: `Bearer ${tokenFor(caller)}`,
    'X-Dash-Caller': caller.kind === 'task' ? `task:${caller.taskId}` : 'orchestrator',
  };
}

function call(body: unknown, headers: Record<string, string> = authHeaders()) {
  return fetch(`http://127.0.0.1:${port}/v1/call`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

/** fetch() silently drops a custom Host header, so Host tests go through node:http. */
function rawCall(host: string): Promise<number> {
  const body = JSON.stringify({ name: 'echo.say', input: { text: 'hi' } });
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method: 'POST',
        path: '/v1/call',
        headers: { ...authHeaders(), Host: host, 'Content-Type': 'application/json' },
      },
      (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

describe('ControlServer', () => {
  it('writes the port file after listen and removes it on stop', async () => {
    const file = controlPaths(userData).port;
    expect(fs.readFileSync(file, 'utf8').trim()).toBe(String(port));
    await server.stop();
    expect(fs.existsSync(file)).toBe(false);
  });

  it('answers a good token with 200 and the result', async () => {
    const res = await call({ name: 'echo.say', input: { text: 'hi' } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ result: { text: 'hi', caller: 'orchestrator' } });

    const asTaskRes = await call({ name: 'echo.say', input: { text: 'x' } }, authHeaders(asTask));
    expect(asTaskRes.status).toBe(200);
  });

  it('counts each call that got no result, by command and kind of answer, on either way in', async () => {
    const cliAs = (caller: typeof orch | typeof asTask, ...argv: string[]) => {
      const form = new URLSearchParams([['cwd', '/'], ...argv.map((word) => ['argv', word])]);
      return fetch(`http://127.0.0.1:${port}/v1/cli`, {
        method: 'POST',
        headers: { ...authHeaders(caller), Accept: 'application/x-ndjson' },
        body: form,
      });
    };
    const cli = (...argv: string[]) => cliAs(orch, ...argv);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const failed = async (run: () => Promise<unknown>) => {
      onFailure.mockClear();
      await run();
      return onFailure.mock.calls;
    };
    const say = (input: unknown) => call({ name: 'echo.say', input });
    expect(await failed(() => say({ text: 'hi' }))).toEqual([]);
    expect(await failed(() => say({}))).toEqual([['echo.say', 'usage', 'orchestrator']]);
    expect(await failed(() => call({ name: '/my/secret', input: {} }))).toEqual([
      ['unknown', 'not_found', 'orchestrator'],
    ]);
    const breaks = (how: string) => failed(() => cli('echo', 'break', '--how', how));
    expect(await breaks('refusal')).toEqual([['echo.break', 'refused', 'orchestrator']]);
    expect(await breaks('bug')).toEqual([['echo.break', 'error', 'orchestrator']]);
    expect(await failed(() => cli('echo', 'say', '--txet', 'hi'))).toEqual([
      ['echo.say', 'usage', 'orchestrator'],
    ]);
    expect(await failed(() => cli('ehco', 'say'))).toEqual([
      ['unknown', 'not_found', 'orchestrator'],
    ]);
    const othersCommand = await failed(() => cliAs(asTask, 'echo', 'break', '--how', 'bug'));
    expect(othersCommand).toEqual([['echo.break', 'refused', 'task']]);
    // Asked for the list of commands, not a command gone wrong.
    expect(await failed(() => cli())).toEqual([]);
    expect(await failed(() => cli('echo', 'say', '--help'))).toEqual([]);
    vi.mocked(console.error).mockRestore();
  });

  it('lists capabilities', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/v1/capabilities`, {
      headers: authHeaders(),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { capabilities: Array<{ name: string }> };
    expect(body.capabilities.map((c) => c.name)).toEqual(['echo.say', 'feed.follow', 'echo.break']);
  });

  it('accepts 127.0.0.1:<port> and localhost:<port> as Host', async () => {
    expect(await rawCall(`127.0.0.1:${port}`)).toBe(200);
    expect(await rawCall(`localhost:${port}`)).toBe(200);
  });

  it('rejects a foreign Host with 403', async () => {
    expect(await rawCall(`evil.example:${port}`)).toBe(403);
    expect(await rawCall(`127.0.0.1:${port + 1}`)).toBe(403);
  });

  it('rejects any Origin header with 403', async () => {
    const res = await call(
      { name: 'echo.say', input: { text: 'hi' } },
      {
        ...authHeaders(),
        Origin: `http://127.0.0.1:${port}`,
      },
    );
    expect(res.status).toBe(403);
  });

  it('rejects a missing or wrong token with 401', async () => {
    expect((await call({ name: 'echo.say', input: { text: 'hi' } }, {})).status).toBe(401);
    const wrong = { ...authHeaders(asTask), 'X-Dash-Caller': 'orchestrator' };
    expect((await call({ name: 'echo.say', input: { text: 'hi' } }, wrong)).status).toBe(401);
    const badCaller = { ...authHeaders(), 'X-Dash-Caller': 'root' };
    expect((await call({ name: 'echo.say', input: { text: 'hi' } }, badCaller)).status).toBe(401);
  });

  it("explains a task's refused token to dashctl alone; every other refusal stays JSON", async () => {
    const cli = (headers: Record<string, string>) =>
      fetch(`http://127.0.0.1:${port}/v1/cli`, {
        method: 'POST',
        headers,
        body: new URLSearchParams([
          ['cwd', '/tmp'],
          ['argv', 'tasks'],
        ]),
      });
    const badTask = { ...authHeaders(asTask), Authorization: 'Bearer nope' };
    const task = await cli(badTask);
    expect(task.status).toBe(401);
    expect(await task.text()).toMatch(
      new RegExp(`^dashctl: Dash refused this session's token .*dashctl tasks restart ${taskId}`),
    );
    const orchestrator = await cli({ ...authHeaders(), Authorization: 'Bearer nope' });
    expect(orchestrator.status).toBe(401);
    expect(await orchestrator.json()).toEqual({ error: 'unauthorized' });
    const viaCall = await call({ name: 'echo.say', input: { text: 'hi' } }, badTask);
    expect(viaCall.status).toBe(401);
    expect(await viaCall.json()).toEqual({ error: 'unauthorized' });
  });

  it('refuses the orchestrator while orchestrator access is off', async () => {
    orchestratorAllowed = false;
    const res = await call({ name: 'echo.say', input: { text: 'hi' } });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'orchestrator access is off in Dash settings' });
    // Task callers do not need the global switch.
    expect(
      (await call({ name: 'echo.say', input: { text: 'x' } }, authHeaders(asTask))).status,
    ).toBe(200);
  });

  it('asks for orchestrator access without a token, and answers with the outcome', async () => {
    const access = () => fetch(`http://127.0.0.1:${port}/v1/access`, { method: 'POST' });
    orchestratorAllowed = false;
    const denied = await access();
    expect(denied.status).toBe(403);
    expect(await denied.text()).toBe('dashctl: orchestrator access is off in Dash settings');
    allowOnAsk = true;
    expect((await access()).status).toBe(200);
    expect(accessAsks).toBe(2);
    expect((await call({ name: 'echo.say', input: { text: 'hi' } })).status).toBe(200);
    // Still only from outside a browser, and only by POST.
    const fromPage = await fetch(`http://127.0.0.1:${port}/v1/access`, {
      method: 'POST',
      headers: { Origin: 'https://evil.example' },
    });
    expect(fromPage.status).toBe(403);
    expect((await fetch(`http://127.0.0.1:${port}/v1/access`)).status).toBe(405);
    expect(accessAsks).toBe(2);
  });

  it('maps registry errors and bad bodies to statuses', async () => {
    expect((await call({ name: 'echo.say', input: { text: 1 } })).status).toBe(400);
    expect((await call({ name: 'missing', input: {} })).status).toBe(404);
    expect((await call('not json')).status).toBe(400);
    expect((await call({ input: {} })).status).toBe(400);
  });

  it('reports a capability that breaks, before or after its first line, and no refusal', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const faults = vi.fn();
    setFaultSink(faults);
    const broken = (how: string) => call({ name: 'echo.break', input: { how } });
    expect((await broken('refusal')).status).toBe(409);
    expect(faults).not.toHaveBeenCalled();
    expect((await broken('bug')).status).toBe(500);
    await (await broken('bug later')).text();
    expect((await broken('refusal of a bug')).status).toBe(404);
    expect(faults.mock.calls).toEqual([
      ['control.capability', expect.any(TypeError)],
      ['control.capability', expect.any(TypeError)],
      ['control.capability', expect.any(ControlError)],
    ]);
    setFaultSink(null);
    error.mockRestore();
  });

  it('rejects a body over 64 KB with 413', async () => {
    const res = await call({ name: 'echo.say', input: { text: 'x'.repeat(70_000) } });
    expect(res.status).toBe(413);
  });

  it('404s unknown routes and 405s wrong methods', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/v1/nope`, { headers: authHeaders() });
    expect(res.status).toBe(404);
    const wrongMethod = await fetch(`http://127.0.0.1:${port}/v1/call`, { headers: authHeaders() });
    expect(wrongMethod.status).toBe(405);
  });
});

describe('a stream capability', () => {
  /** Read from the body until `count` whole lines have come. */
  async function readLines(
    reader: ReadableStreamDefaultReader<Uint8Array>,
    count: number,
    buffered = { text: '' },
  ): Promise<unknown[]> {
    const decoder = new TextDecoder();
    while (buffered.text.split('\n').length - 1 < count) {
      const { value, done } = await reader.read();
      if (done) break;
      buffered.text += decoder.decode(value, { stream: true });
    }
    const lines = buffered.text.split('\n');
    buffered.text = lines.slice(count).join('\n');
    return lines.slice(0, count).map((l) => JSON.parse(l));
  }

  it('answers /v1/call with JSON lines as they come, and ends when the client goes', async () => {
    const res = await call({ name: 'feed.follow', input: {} });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/x-ndjson; charset=utf-8');
    const reader = res.body!.getReader();
    const buffered = { text: '' };
    expect(await readLines(reader, 1, buffered)).toEqual([{ n: 0 }]);
    feed!.emit({ n: 1 });
    expect(await readLines(reader, 1, buffered)).toEqual([{ n: 1 }]);
    feed!.emit({ n: 2 });
    feed!.emit({ n: 3 });
    expect(await readLines(reader, 2, buffered)).toEqual([{ n: 2 }, { n: 3 }]);
    expect(feedEnded).toBe(false);
    await reader.cancel();
    await vi.waitFor(() => expect(feedEnded).toBe(true));
  });

  it('keeps a refusal before the first line a plain status', async () => {
    const res = await call({ name: 'feed.follow', input: { fail: true } });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'no feed today' });
  });

  it('ends a running stream on stop', async () => {
    const res = await call({ name: 'feed.follow', input: {} });
    const reader = res.body!.getReader();
    await readLines(reader, 1);
    await server.stop();
    await vi.waitFor(() => expect(feedEnded).toBe(true));
    await expect(
      (async () => {
        while (!(await reader.read()).done);
      })(),
    ).rejects.toThrow();
  });

  it('streams to a dashctl that says it can, and refuses an older one', async () => {
    const cli = (headers: Record<string, string>) =>
      fetch(`http://127.0.0.1:${port}/v1/cli`, {
        method: 'POST',
        headers: { ...authHeaders(), ...headers },
        body: new URLSearchParams([
          ['cwd', '/tmp'],
          ['argv', 'feed'],
          ['argv', 'follow'],
        ]),
      });
    const old = await cli({});
    expect(old.status).toBe(422);
    expect(await old.text()).toMatch(/^dashctl feed follow: this dashctl is too old/);
    expect(feed).toBeNull();

    const res = await cli({ Accept: 'application/x-ndjson, text/plain' });
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();
    expect(await readLines(reader, 1)).toEqual([{ n: 0 }]);
    await reader.cancel();
    await vi.waitFor(() => expect(feedEnded).toBe(true));
  });
});
