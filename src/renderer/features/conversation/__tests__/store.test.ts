import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withChannels } from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { ConversationPage, ConversationRange } from '@shared/conversation/transcript';
import '../module';

const disposeTaskAgents = vi.hoisted(() => vi.fn());
vi.mock('@renderer/features/terminal/browser', () => ({
  sessionRegistry: { disposeTaskAgents },
  setTaskTyper: vi.fn(),
}));

/* A task's conversation as it is read: the newest stretch, what follows it, and what a person asks for before it. */

let store: typeof import('../store');
let platform: typeof import('@renderer/platform');
const stops: Array<() => void> = [];

/** Main's side: a transcript of entries one byte long each, and the pages it gives. */
let file: { sessionId: string; length: number };
const PAGE = 3;
const page = (start: number, end: number): ConversationPage => ({
  sessionId: file.sessionId,
  start,
  end,
  entries: Array.from({ length: end - start }, (_, i) => ({
    id: `${start + i}`,
    parent: null,
    message: null,
    at: null,
    copiedFrom: null,
    blocks: [],
  })),
});
const readFile = ({ range }: { taskId: string; range: ConversationRange }) => {
  const { sessionId, length } = file;
  const known =
    range.at !== 'newest' && range.sessionId === sessionId && range.offset <= length ? range : null;
  if (known?.at === 'after') return page(known.offset, length);
  const end = known?.offset ?? length;
  return page(Math.max(0, end - PAGE), end);
};
/** Answers from the file as it is when asked, a moment later, as main does. */
const read = vi.fn(async (arg: Parameters<typeof readFile>[0]) => {
  const data = readFile(arg);
  await new Promise((r) => setTimeout(r, 5));
  return { success: true as const, data };
});

beforeEach(async () => {
  vi.resetModules();
  read.mockClear();
  disposeTaskAgents.mockClear();
  file = { sessionId: 's1', length: 5 };
  (globalThis as unknown as { window: unknown }).window = {
    electronAPI: withChannels({ 'conversation:read': read, on: vi.fn(() => () => {}) }),
  };
  platform = await import('@renderer/platform');
  store = await import('../store');
  stops.push(platform.runInit((await import('../module')).conversationModule.init));
  stops.push(store.conversation.subscribe('t1', () => {}));
  await settle();
});
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  delete (globalThis as unknown as { window?: unknown }).window;
});

const settle = () => new Promise((r) => setTimeout(r, 30));
const changed = async (taskId = 't1') => {
  platform.bus.emit('conversation:changed', { taskId });
  await settle();
};
const shown = () => store.conversation.get('t1').data?.entries.map(({ id }) => Number(id));

describe('conversation store', () => {
  it('adds what the session writes to what it holds', async () => {
    expect(shown()).toEqual([2, 3, 4]);
    file.length = 7;
    await changed();
    expect(shown()).toEqual([2, 3, 4, 5, 6]);
  });

  it('puts an earlier stretch before it, and still follows the session', async () => {
    await store.showEarlier('t1');
    expect(shown()).toEqual([0, 1, 2, 3, 4]);
    file.length = 6;
    await changed();
    expect(shown()).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('starts over in the new session after a /clear', async () => {
    file = { sessionId: 's2', length: 1 };
    await changed();
    expect(shown()).toEqual([0]);
    expect(store.conversation.get('t1').data?.sessionId).toBe('s2');
  });

  it('loses neither when the session writes while an earlier stretch is read', async () => {
    const earlier = store.showEarlier('t1');
    await new Promise((r) => setTimeout(r, 2));
    file.length = 6;
    platform.bus.emit('conversation:changed', { taskId: 't1' });
    await earlier;
    expect(shown()).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it("reads nothing for another task's change", async () => {
    read.mockClear();
    await changed('t2');
    expect(read).not.toHaveBeenCalled();
  });
});

it("lets the agents' terminals go once sessions show as conversations", async () => {
  const { useSettings } = await import('@renderer/state/settings');
  useSettings.setState({ showConversation: true });
  expect(disposeTaskAgents).toHaveBeenCalledOnce();
  useSettings.setState({ showConversation: false });
  expect(disposeTaskAgents).toHaveBeenCalledOnce();
});
