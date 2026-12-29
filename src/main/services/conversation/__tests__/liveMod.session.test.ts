import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../../../claude-mod/hooks/register.mjs';
import { livePostSchema } from '@main/claudeContract/screenReader';
import { NOTHING_LIVE, takeUpdate, type Live, type LivePost } from '@shared/conversation/live';

/*
 * The mod as a session runs it: its hooks, called as Claude Code calls them (in
 * the order seen on 2.1.358), and what a Dash that takes its posts then holds.
 */

type Chunk = Record<string, unknown>;
type Next = (e: unknown) => unknown;
type Hook = ($: unknown, e: unknown, next: Next) => unknown;

let hooks: Record<string, Hook>;
let env: Record<string, string>;
/** The env in the settings file the session was started on: Claude Code sets it in `env` too. */
let given: Record<string, string>;
let dash: { live: Live; posts: LivePost[]; answer: (body: string) => Promise<unknown> };
let agents: Record<string, unknown>[];
let commands: { name: string; description: string; source: string }[];
let port: string;

const dashTakes = async (body: string) => {
  const update = livePostSchema.parse(JSON.parse(body));
  dash.posts.push(update);
  const live = takeUpdate(dash.live, update);
  dash.live = live ?? NOTHING_LIVE;
  return { ok: true, text: JSON.stringify({ isTaken: !!live, isWatched: true }) };
};

const engine = {
  env: { get: async (name: string) => ({ ...env, ...given })[name] },
  settings: {
    read: async ({ source, key }: { source: string; key: string }) =>
      source === 'flag' && key === 'env' ? given : undefined,
  },
  fs: { read: async () => port },
  http: { fetch: vi.fn((_url: string, { body }: { body: string }) => dash.answer(body)) },
  clock: {
    sleep: (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
    every: (ms: number, fn: () => void) => {
      const timer = setInterval(fn, ms);
      return { cancel: () => clearInterval(timer) };
    },
  },
  agent: { list: async () => agents },
  command: { list: async () => commands },
  ui: { invalidate: () => {} },
};

const emit = (name: string, e: unknown = {}) => hooks[name]!(engine, e, async () => ({}));
const append = (door: string, uuid: string, message: unknown, agentId?: string) =>
  emit('session.append', { door, uuid, message, agentId });
const recorded = (uuid: string, ...content: unknown[]) => append('response', uuid, { content });

/** One response of the model; `during` runs with each chunk's place in it. */
async function respond(
  chunks: (Chunk | (() => unknown))[],
  { stopReason = 'end_turn' as string | null, agentId = undefined as string | undefined } = {},
) {
  const beneath = async function* () {
    for (const chunk of chunks) {
      if (typeof chunk === 'function') await chunk();
      else yield chunk;
    }
    return { stopReason };
  };
  const passed: Chunk[] = [];
  const stream = hooks['turn.step']!(engine, { agentId }, beneath) as AsyncGenerator<Chunk>;
  for (let step = await stream.next(); !step.done; step = await stream.next()) {
    passed.push(step.value);
  }
  return passed;
}
const text = (words: string, index = 0) => ({ kind: 'text', index, text: words });
const settled = () => vi.advanceTimersByTimeAsync(100);
const held = () => dash.live.blocks.map(({ kind, text: words, row }) => [kind, words, row]);

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  engine.http.fetch.mockClear();
  hooks = {};
  agents = [];
  commands = [];
  port = '4321\n';
  dash = { live: NOTHING_LIVE, posts: [], answer: dashTakes };
  env = {};
  given = { DASH_LIVE_PORT_FILE: '/port', DASH_LIVE_TASK: 't1', DASH_LIVE_TOKEN: 'secret' };
  // @ts-expect-error -- plain JavaScript, as Claude Code loads it
  const mod = (await import('../../../../../claude-mod/hooks/register.mjs')) as {
    register: (on: (name: string, ...rest: unknown[]) => void) => void;
  };
  mod.register((name, ...rest) => (hooks[name] = rest.at(-1) as Hook));
});
afterEach(() => vi.useRealTimers());

const start = async () => {
  await emit('session.start');
  await settled();
};

describe('the reply', () => {
  beforeEach(start);

  it('reaches Dash in order, and is passed on untouched', async () => {
    const chunks = [
      { kind: 'engine', ref: 1 },
      text('One '),
      text('two '),
      settled,
      text('three'),
      () => recorded('r1', { type: 'text', text: 'One two three' }),
      { kind: 'tool', index: 1, id: 'c1', name: 'Bash' },
      { kind: 'input', index: 1, json: '{"command":"ls"}' },
      settled,
    ];
    const passed = await respond([
      ...chunks,
      () =>
        expect(held()).toEqual([
          ['text', 'One two three', 'r1'],
          ['tool', '{"command":"ls"}', null],
        ]),
    ]);
    expect(passed).toEqual(chunks.filter((c) => typeof c !== 'function'));
  });

  it('gives up a response in a shape it does not know, and passes it on untouched', async () => {
    const unknown = {
      get kind(): string {
        throw new Error('unknown');
      },
    };
    const chunks = [text('One '), unknown, text('two')];
    const passed = await respond([...chunks, settled, () => expect(held()).toEqual([])]);
    expect(passed).toHaveLength(3);

    await respond([text('Next'), settled, () => expect(held()).toEqual([['text', 'Next', null]])]);
  });

  it('lets a line it cannot read into the transcript, and has Dash read the file', async () => {
    const before = () => (dash.posts.at(-1) as unknown as { recorded: number }).recorded;
    for (const message of [{ content: null }, {}, null]) {
      await settled();
      const was = before();
      await expect(append('response', 'r1', message)).resolves.toEqual({});
      await settled();
      expect(before()).toBeGreaterThan(was);
    }
  });

  it('never waits for a Dash that does not answer', async () => {
    dash.answer = () => new Promise(() => {});
    engine.http.fetch.mockClear();
    const chunks = [text('a'), text('b'), text('c')];
    await expect(respond(chunks)).resolves.toEqual(chunks);
    expect(engine.http.fetch.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it('goes on, whole, to a Dash that restarted in the middle of it', async () => {
    await respond([
      text('Before. '),
      settled,
      () => (dash.answer = () => Promise.reject(new Error('refused'))),
      text('Meanwhile. '),
      settled,
      () => {
        dash.answer = dashTakes;
        dash.live = NOTHING_LIVE;
      },
      text('After.'),
      () => vi.advanceTimersByTimeAsync(1100),
      () => expect(held()).toEqual([['text', 'Before. Meanwhile. After.', null]]),
    ]);
  });

  it('starts over when the request is made again', async () => {
    await respond([
      text('Lost'),
      () => append('notice', 'n1', { name: 'api_error', content: [] }),
      text('Kept'),
      settled,
      () => expect(held()).toEqual([['text', 'Kept', null]]),
    ]);
  });

  it('that an interrupt cut short gives way to the note of it', async () => {
    await respond([text('Half a sent')], { stopReason: null });
    await append('note', 'n1', {
      content: [{ type: 'text', text: '[Request interrupted by user]' }],
    });
    await emit('turn.complete');
    await settled();
    expect(held()).toEqual([['text', 'Half a sent', 'n1']]);
  });

  it('leaves nothing behind when it was never recorded', async () => {
    await respond([text('Half a sent')], { stopReason: null });
    await emit('turn.complete');
    await settled();
    expect(held()).toEqual([]);
  });

  it('is gone with the conversation on /clear', async () => {
    await respond([text('Hi'), () => recorded('r1', { type: 'text', text: 'Hi' })]);
    await emit('session.load');
    await settled();
    expect(held()).toEqual([]);
  });

  it('shows thinking while it lasts, never what is thought', async () => {
    await respond([
      { kind: 'thinking', index: 0, text: 'secretly' },
      settled,
      () => expect(held()).toEqual([['thinking', '', null]]),
      () => recorded('r1', { type: 'thinking', thinking: 'secretly' }),
      settled,
      () => expect(held()).toEqual([]),
    ]);
  });

  it('is not a subagent’s', async () => {
    await respond([text('Mine'), settled], { agentId: 'a1' });
    await append('response', 'r1', { content: [{ type: 'text', text: 'Mine' }] }, 'a1');
    await settled();
    expect(held()).toEqual([]);
  });
});

describe('subagents', () => {
  const agent = (id: string, status: string) => ({
    id,
    status,
    type: 'Explore',
    description: 'Look around',
    startTime: 5,
    tokenCount: 1500,
  });
  const shown = () => dash.live.agents.map(({ id, tokens }) => [id, tokens]);

  it('are listed while they run, read again each second, and then no more', async () => {
    await start();
    await vi.advanceTimersByTimeAsync(5000);
    agents = [agent('a1', 'running'), agent('a2', 'completed')];
    await emit('turn.start', { agentId: 'a1' });
    await settled();
    expect(shown()).toEqual([['a1', 1500]]);
    agents = [{ ...agent('a1', 'waiting'), tokenCount: 2000 }];
    await vi.advanceTimersByTimeAsync(1100);
    expect(shown()).toEqual([['a1', 2000]]);
    agents = [agent('a1', 'completed')];
    await vi.advanceTimersByTimeAsync(5000);
    expect(shown()).toEqual([]);
    const posts = dash.posts.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(dash.posts.length).toBe(posts);
  });
});

describe('scripts in the background', () => {
  beforeEach(start);
  const shown = () => dash.live.scripts.map(({ id, description }) => [id, description]);
  const call = async (e: object, result: unknown) => {
    const answer = { result };
    await expect(hooks['tool.call']!(engine, e, async () => answer)).resolves.toBe(answer);
    await settled();
  };
  const bash = { tool: 'Bash', description: 'Dev server', command: 'pnpm dev' };
  const queue = async (words: string) => {
    await append('queue', 'q1', { content: [{ type: 'text', text: words }] });
    await settled();
  };

  it('are listed from when they started until the word that they ended', async () => {
    const at = Date.now();
    await call(bash, { stdout: '', backgroundTaskId: 's1' });
    await call({ tool: 'Monitor', description: 'CI', command: 'gh run watch' }, { taskId: 'm1' });
    await call(bash, { stdout: 'ran to its end' });
    expect(dash.live.scripts[0]).toEqual({
      id: 's1',
      description: 'Dev server',
      command: 'pnpm dev',
      startedAt: at,
      watches: null,
    });
    expect(shown()).toEqual([
      ['s1', 'Dev server'],
      ['m1', 'CI'],
    ]);
    await queue('<task-notification>\n<task-id>m1</task-id>\n<summary>a line of it</summary>');
    await queue('about <task-id>s1</task-id><status>completed</status>');
    expect(shown()).toHaveLength(2);
    await queue(
      '<task-notification>\n<task-id>s1</task-id>\n<status>killed</status>\n<summary>x</summary>',
    );
    expect(shown()).toEqual([['m1', 'CI']]);
    await call({ tool: 'TaskStop', task_id: 'm1' }, { task_id: 'm1', task_type: 'monitor' });
    expect(shown()).toEqual([]);
  });

  it('are set right as a turn ends, with no start for one first heard of there', async () => {
    await call(bash, { backgroundTaskId: 's1' });
    const running = (...tasks: object[]) => emit('classic.Stop', { background_tasks: tasks });
    await running(
      { id: 's2', type: 'shell', status: 'running', description: 'Watch', command: 'tsc -w' },
      { id: 'a1', type: 'subagent', status: 'running', description: 'Look around' },
    );
    await settled();
    expect(dash.live.scripts).toEqual([
      { id: 's2', description: 'Watch', command: 'tsc -w', startedAt: null, watches: null },
    ]);
    await emit('classic.Stop', {});
    await settled();
    expect(shown()).toHaveLength(1);
  });

  it('never keep a call from its answer', async () => {
    for (const result of [undefined, null, 'denied']) await call(bash, result);
    await call(bash, { backgroundTaskId: 's1' });
    expect(shown()).toHaveLength(1);
  });
});

describe('what the person can run', () => {
  const listed = () => dash.posts.filter((post) => post.commands).at(-1)?.commands;
  const describeIt = (command: string, menu: object) =>
    hooks['command.describe']!(engine, { command }, async () => menu);

  beforeEach(async () => {
    commands = [
      { name: 'model', description: 'Long words for Claude', source: 'builtin' },
      { name: 'for-claude', description: 'Only Claude may', source: 'user' },
    ];
    const answer = { description: 'Switch model', argumentHint: '[model]', isHidden: false };
    await expect(describeIt('model', answer)).resolves.toBe(answer);
    await describeIt('for-claude', { description: 'Only Claude may', isHidden: true });
    await start();
  });

  it('is told as the menu shows it, without what that hides', () => {
    expect(listed()).toEqual([
      { name: 'model', description: 'Switch model', argumentHint: '[model]', source: 'builtin' },
    ]);
  });

  it("is told again when it changes, as with a server's prompts, and only then", async () => {
    // Past the last look at the subagents.
    await vi.advanceTimersByTimeAsync(5000);
    const { length } = dash.posts;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(dash.posts).toHaveLength(length);
    commands = [{ name: 'srv:greet (MCP)', description: 'Greets', source: 'mcp' }];
    await vi.advanceTimersByTimeAsync(5000);
    expect(listed()).toEqual([{ name: 'srv:greet (MCP)', description: 'Greets', source: 'mcp' }]);
  });

  it('is told to a Dash that started since', async () => {
    const { length } = dash.posts;
    port = '9876\n';
    await vi.advanceTimersByTimeAsync(5000);
    expect(dash.posts.slice(length).some((post) => post.commands)).toBe(true);
    expect(engine.http.fetch.mock.lastCall![0]).toContain(':9876/');
  });
});

describe('where it stays quiet', () => {
  const says = async () => {
    await start();
    await respond([text('Hi'), settled]);
    return engine.http.fetch.mock.calls.length > 0;
  };

  it("is a `claude` started inside the session, which has the session's env but not its settings file", async () => {
    env = given;
    given = {};
    expect(await says()).toBe(false);
  });

  it('is a session that may not read its settings', async () => {
    vi.spyOn(engine.settings, 'read').mockRejectedValueOnce(new Error('denied'));
    expect(await says()).toBe(false);
  });

  it.each([
    [{ HTTP_PROXY: 'http://proxy' }, false],
    [{ http_proxy: 'http://proxy', NO_PROXY: 'example.com' }, false],
    [{ ALL_PROXY: 'socks5://proxy', NO_PROXY: '127.0.0.1', no_proxy: 'example.com' }, false],
    [{ ALL_PROXY: 'socks5://proxy', NO_PROXY: 'localhost' }, true],
    [{ HTTP_PROXY: 'http://proxy', NO_PROXY: 'example.com, 127.0.0.1' }, true],
    [{ HTTP_PROXY: 'http://proxy', no_proxy: '*' }, true],
  ])('is behind a proxy that would get the conversation: %j', async (proxy, expected) => {
    env = { ...env, ...proxy };
    expect(await says()).toBe(expected);
  });
});
