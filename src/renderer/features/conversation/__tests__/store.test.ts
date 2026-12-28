import type { Task } from '@shared/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withChannels } from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { ConversationPage, ConversationRange } from '@shared/conversation/transcript';
import '../module';

const disposeAgents = vi.hoisted(() => vi.fn<(isGone: (taskId: string) => boolean) => void>());
vi.mock('@renderer/features/terminal/browser', () => ({
  sessionRegistry: { disposeAgents },
  setTaskTyper: vi.fn(),
}));

/* A task's conversation as it is read: the newest stretch, what follows it, and what a person asks for before it. */

let store: typeof import('../store');
let platform: typeof import('@renderer/platform');
const stops: Array<() => void> = [];

/** Main's side: a transcript of entries one byte long each, and the pages it gives. */
let file: { sessionId: string; length: number };
const PAGE = 3;
/** More than this since is not read at once. */
const READ_ON = 10;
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
  if (known?.at === 'after' && length - known.offset <= READ_ON) return page(known.offset, length);
  const end = known?.at === 'before' ? known.offset : length;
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
  disposeAgents.mockClear();
  file = { sessionId: 's1', length: 5 };
  (globalThis as unknown as { window: unknown }).window = {
    ...{ addEventListener: () => {}, removeEventListener: () => {} },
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

  it('starts over at the newest where too much was written since, and goes on from there', async () => {
    file.length = 50;
    await changed();
    expect(shown()).toEqual([47, 48, 49]);
    await store.showEarlier('t1');
    file.length = 51;
    await changed();
    expect(shown()).toEqual([44, 45, 46, 47, 48, 49, 50]);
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

it("lets the terminals of the agents that show as conversations go, by the task's choice or the setting", async () => {
  const { useSettings } = await import('@renderer/state/settings');
  const { useProjects } = await import('@renderer/state/projects');
  const task = (id: string, showConversation: boolean | null) => ({ id, showConversation }) as Task;
  const gone = () => {
    const isGone = disposeAgents.mock.lastCall![0];
    return ['own', 'by setting', 'terminal'].filter(isGone);
  };
  useProjects.setState({
    tasksByProject: { p1: [task('own', true), task('by setting', null), task('terminal', false)] },
  });
  expect(gone()).toEqual(['own']);
  useSettings.setState({ showConversation: true });
  expect(gone()).toEqual(['own', 'by setting']);
});
