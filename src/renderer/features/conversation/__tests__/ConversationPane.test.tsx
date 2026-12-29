// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Dock } from '@shared/conversation/dock';
import type { Panel, PanelItem } from '@shared/conversation/panel';
import type { Task } from '@shared/types';

/* Where the keyboard is in a conversation while its session attaches and once it has, and what a held key or a drop does there. */

const toasted = vi.hoisted(() => vi.fn());
const request = vi.hoisted(() =>
  vi.fn((_channel: string, _arg?: unknown) => Promise.resolve(null)),
);
vi.mock('@renderer/platform', async (actual) => ({
  ...(await actual<typeof import('@renderer/platform')>()),
  request,
  ipc: () => ({
    getPathForFile: (file: File) => (file.name === 'page.png' ? '' : `/d/${file.name}`),
  }),
  toast: { error: toasted },
}));

const { ConversationPane } = await import('../ConversationPane');
const { takeDock, useDocks } = await import('../dockStore');
const { draftIn, draftOf, setDraft, useDrafts } = await import('../draftStore');
const { focus } = await import('@renderer/state/keyboard');
const { useProjects } = await import('@renderer/state/projects');
const { useRuntime } = await import('@renderer/state/runtime');
const { useSettings } = await import('@renderer/state/settings');

const option = (key: string, label: string, selected = false): PanelItem => ({
  ...{ kind: 'option', key, label, description: null, detail: null },
  ...{ selected, disabled: false, opens: false },
});
/** Asks with two options, or `several` of them, or for words. */
const asks = (input: Panel['input']): Dock => ({
  kind: 'panel',
  rev: 1,
  outcome: null,
  panel: {
    ...{ fidelity: 'parsed', title: 'Asked', from: null, tabs: [], over: null, onTabs: false },
    ...{ isPrompt: true, input, hints: [], announced: [], raw: [], cursor: null },
    items: input.kind === 'text' ? [] : [option('1', 'Yes', true), option('2', 'No')],
  },
});
const compose: Dock = {
  kind: 'compose',
  busy: false,
  queued: false,
  mode: null,
  promptComing: false,
  pane: null,
  draft: '',
  pasted: [],
};

/** The page's own listener for focus that left with its element, which happy-dom tells nobody of. */
const take = async (dock: Dock) => {
  const had = document.activeElement!;
  await act(async () => takeDock('t', dock));
  if (!had.isConnected) focus.lost(had);
  await act(() => vi.advanceTimersByTimeAsync(20));
};
const box = () => screen.getByRole('textbox', { name: 'Message to Claude' });

beforeEach(() => {
  vi.useFakeTimers();
  useDocks.setState({}, true);
  render(
    <>
      <button>Elsewhere</button>
      <ConversationPane taskId="t" cwd="/w" />
    </>,
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('a session that takes long to attach', () => {
  it('has the keyboard in its box once that is there', async () => {
    focus.land('agent');
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    await take({ kind: 'starting' });
    // What the person types meanwhile is no reason to leave the keyboard out of the box.
    fireEvent.keyDown(document.activeElement!, { key: 'f' });
    focus.input('key');
    await take(compose);
    expect(document.activeElement).toBe(box());
  });

  it.each(['the conversation', 'another place'])(
    'leaves the keyboard in %s, where the person took it',
    async (place) => {
      focus.land('agent');
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      const to =
        place === 'another place'
          ? screen.getByRole('button', { name: 'Elsewhere' })
          : screen.getByRole('region', { name: 'Conversation' });
      focus.input('pointer');
      to.focus();
      await take(compose);
      expect(document.activeElement).toBe(to);
    },
  );
});

describe('a session that is not there to talk to', () => {
  it.each<[string, Dock, string]>([
    ['waits to change over', { kind: 'switching' }, 'Restart it now'],
    ['could not be attached', { kind: 'detached', problem: 'no such job' }, 'Try again'],
  ])('has no button take what is typed when it %s', async (_, dock, name) => {
    focus.land('agent');
    await take({ kind: 'starting' });
    await take(dock);
    const button = screen.getByRole('button', { name });
    expect(document.activeElement).not.toBe(button);
    expect(document.activeElement!.closest('[data-conversation-dock]')).toBeTruthy();
    await take(compose);
    expect(document.activeElement).toBe(box());
  });
});

describe('a session that waits to change over while Claude asks something in its terminal', () => {
  const setShowConversation = vi.fn(async () => {});
  const task = { id: 't', projectId: 'p', showConversation: null } as Task;
  const activity = (state: 'busy' | 'waiting') =>
    act(async () => useRuntime.setState({ taskActivity: { t: { state } } }));
  beforeEach(() => {
    setShowConversation.mockClear();
    useProjects.setState({ tasksByProject: { p: [task] }, setShowConversation });
  });
  afterEach(() => useRuntime.setState({ taskActivity: {} }));

  it('says so, and offers the terminal before a restart that cuts the turn off', async () => {
    await take({ kind: 'switching' });
    await activity('busy');
    expect(screen.queryByRole('button', { name: 'Show the terminal' })).toBeNull();
    await activity('waiting');
    screen.getByText('Claude is waiting for your answer');
    const names = screen.getAllByRole('button').map((button) => button.textContent);
    expect(names.slice(-2)).toEqual(['Show the terminal', 'Restart it now']);
  });

  it.each([
    ['its own choice, where the setting is on', true, false],
    ['the setting again, where that is off', false, null],
  ])('shows the terminal by %s', async (_, showConversation, choice) => {
    useSettings.setState({ showConversation });
    await take({ kind: 'switching' });
    await activity('waiting');
    fireEvent.click(screen.getByRole('button', { name: 'Show the terminal' }));
    expect(setShowConversation).toHaveBeenCalledWith(task, choice);
  });
});

describe('files dropped on the conversation', () => {
  const pane = () => screen.getByRole('region', { name: 'Conversation' });
  const drag = (types: string[], ...names: string[]) => ({
    dataTransfer: { types, files: names.map((name) => new File([], name)) },
  });
  const attached = () => draftIn(useDrafts.getState(), 't').files.map(({ path }) => path);
  beforeEach(() => useDrafts.setState({}, true));

  it('go with the message, the keyboard in its box', async () => {
    await take(compose);
    const files = drag(['Files'], 'a.txt', 'b.png');
    // Prevented, or the window would take no drop.
    expect(fireEvent.dragOver(pane(), files)).toBe(false);
    act(() => void fireEvent.drop(pane(), files));
    expect(attached()).toEqual(['/d/a.txt', '/d/b.png']);
    expect(document.activeElement).toBe(box());
  });

  it('wait with the message while Claude asks something, which says so', async () => {
    await take(asks({ kind: 'text', value: '' }));
    act(() => void fireEvent.drop(pane(), drag(['Files'], 'a.txt')));
    expect(attached()).toEqual(['/d/a.txt']);
    screen.getByText('Your unsent message is kept.');
  });

  it('are said to be left out where they are no files here, and another drag passes over', () => {
    fireEvent.drop(pane(), drag(['Files'], 'page.png'));
    expect(toasted).toHaveBeenCalledOnce();
    expect(fireEvent.dragOver(pane(), drag(['text/plain']))).toBe(true);
    expect(attached()).toEqual([]);
  });
});

describe('Enter held down', () => {
  /** As the browser does: a button is pressed by each of them, unless that is prevented. */
  const enter = (init: KeyboardEventInit = {}) =>
    act(async () => {
      const at = document.activeElement as HTMLElement;
      const goesOn = fireEvent.keyDown(at, { key: 'Enter', ...init });
      if (goesOn && at instanceof HTMLButtonElement) at.click();
    });
  const done = (channel: string) => request.mock.calls.filter(([name]) => name === channel);
  const numbers = { kind: 'number', min: 1, max: 2, typed: '' } as const;
  const settle = () => act(() => vi.advanceTimersByTimeAsync(700));
  beforeEach(() => request.mockClear());

  it('does not send the message that was kept, which a press does', async () => {
    setDraft('t', 'half a thought');
    await take(compose);
    box().focus();
    await enter({ repeat: true });
    expect(draftOf('t')).toBe('half a thought');
    expect(done('conversation:send')).toEqual([]);
    await enter();
    expect(done('conversation:send')).toHaveLength(1);
  });

  it.each<[string, Panel['input'], () => HTMLElement]>([
    ['options', { ...numbers, several: false }, () => screen.getByRole('button', { name: /Yes/ })],
    ['several options', { ...numbers, several: true }, () => screen.getAllByRole('checkbox')[0]!],
    ['words', { kind: 'text', value: 'mine' }, () => screen.getByLabelText('Your answer')],
  ])('answers nothing asked with %s, which a press does', async (_, input, at) => {
    await take(asks(input));
    await settle();
    at().focus();
    await enter({ repeat: true });
    expect(done('conversation:act')).toEqual([]);
    await enter();
    expect(done('conversation:act')).toHaveLength(1);
  });

  it('goes on starting lines in the box with Shift', async () => {
    await take(compose);
    box().focus();
    expect(fireEvent.keyDown(box(), { key: 'Enter', shiftKey: true, repeat: true })).toBe(true);
    expect(fireEvent.keyDown(box(), { key: 'Enter', repeat: true })).toBe(false);
  });
});
