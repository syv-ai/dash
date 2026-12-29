// @vitest-environment happy-dom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { toRows, type ConversationEntry } from '@shared/conversation/transcript';
import type { LiveAgent, LiveScript, LiveBlockUpdate } from '@shared/conversation/live';
import { withChannels } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { MessageScroller } from '@renderer/ui/primitives';
import { ConversationRows } from '../ConversationRows';
import { dropLive, takeLive } from '../liveStore';
import { SessionStrip } from '../SessionStrip';

const block = (part: Partial<LiveBlockUpdate>): LiveBlockUpdate => ({
  ...{ id: 1, kind: 'text', name: null, callId: null, row: null, from: 0, text: '' },
  ...part,
});
const entry = (id: string): ConversationEntry => ({
  ...{ id, parent: null, message: null, at: null, copiedFrom: null, blocks: [] },
});
const take = (blocks: LiveBlockUpdate[], agents: LiveAgent[] = [], scripts: LiveScript[] = []) =>
  act(() => takeLive('t1', { blocks, agents, scripts }));

beforeEach(() => {
  Object.assign(window, { electronAPI: withChannels({ getHomeDir: () => '/home/me' }) });
  dropLive('t1');
});

const claude = (id: string, text: string): ConversationEntry => ({
  ...entry(id),
  blocks: [{ kind: 'claude', text: { text, cut: 0 } }],
});
const rowsOf = (entries: ConversationEntry[], life = { isLive: true, isAwake: true }) => (
  <MessageScroller label="Conversation" isGrowing={false} onJump={() => {}}>
    <ConversationRows
      taskId="t1"
      cwd="/p"
      entries={entries}
      rows={toRows(entries, false)}
      from={0}
      days={new Map()}
      {...life}
    />
  </MessageScroller>
);
const said = () =>
  [
    ...document.querySelectorAll(
      '[data-row=claude] .type-prose, [data-row=notice] [data-slot=marker]',
    ),
  ].map((words) => words.textContent);

it('shows the reply grow, and records it in the very element it grew in', () => {
  const { rerender } = render(rowsOf([]));
  take([block({ text: 'Hello ' })]);
  take([block({ from: 6, text: '**you**' })]);
  expect(said()).toEqual(['Hello you']);
  const row = document.querySelector('[data-message-id]')!;
  const words = row.querySelector('p');
  // Recorded, while the file is yet to be read: it stays.
  take([block({ from: 13, row: 'e1' })]);
  rerender(rowsOf([entry('e0')]));
  expect(said()).toEqual(['Hello you']);
  rerender(rowsOf([entry('e0'), claude('e1', 'Hello **you**')]));
  expect(said()).toEqual(['Hello you']);
  // The next reply drops the block; the row it became is its own by then.
  take([block({ id: 2, text: 'And' })]);
  expect(said()).toEqual(['Hello you', 'And']);
  expect(document.querySelector('[data-message-id]')).toBe(row);
  expect(row.querySelector('p')).toBe(words);
});

it('brings in only what is new: not what it opened with, what is read later or what was seen written', () => {
  const coming = () =>
    [...document.querySelectorAll('[data-message-id].animate-row-in')].map((row) =>
      row.textContent.replace(/\d\d:\d\d/, ''),
    );
  const old = [claude('e1', 'One'), claude('e2', 'Two')];
  const { rerender } = render(rowsOf(old));
  expect(coming()).toEqual([]);
  rerender(rowsOf([claude('e0', 'Earlier'), ...old]));
  expect(coming()).toEqual([]);
  rerender(rowsOf([...old, claude('e3', 'Three')]));
  expect(coming()).toEqual(['Three']);
  take([block({ text: 'Four', row: 'e4' })]);
  const written = [...document.querySelectorAll('[data-message-id]')].at(-1);
  rerender(rowsOf([...old, claude('e3', 'Three'), claude('e4', 'Four')]));
  expect(coming()).toEqual(['Three', 'Four']);
  expect([...document.querySelectorAll('[data-message-id]')].at(-1)).toBe(written);
});

it('brings in what follows a rewind as new', () => {
  const { rerender } = render(rowsOf([claude('e1', 'One'), claude('e2', 'Two')]));
  rerender(rowsOf([claude('e1', 'One')]));
  expect(document.querySelectorAll('.animate-row-in')).toHaveLength(0);
  rerender(rowsOf([claude('e1', 'One'), claude('e3', 'Other')]));
  expect(document.querySelectorAll('.animate-row-in')).toHaveLength(1);
});

it('finds a reply that was cut short in the row before the note of it', () => {
  const { rerender } = render(rowsOf([]));
  take([block({ text: 'Half a' })]);
  const row = document.querySelector('[data-message-id]');
  take([block({ from: 6, row: 'note' })]);
  const note: ConversationEntry = {
    ...entry('note'),
    blocks: [{ kind: 'notice', text: 'You interrupted Claude', detail: null }],
  };
  rerender(rowsOf([claude('unheard', 'Half a'), note]));
  expect(said()).toEqual(['Half a', 'You interrupted Claude']);
  expect(document.querySelector('[data-message-id]')).toBe(row);
});

it('keeps rows apart when a session started again counts its blocks anew', () => {
  const { rerender } = render(rowsOf([]));
  take([block({ text: 'One', row: 'e1' })]);
  rerender(rowsOf([claude('e1', 'One')]));
  take([]);
  take([block({ text: 'Two' })]);
  expect(said()).toEqual(['One', 'Two']);
  const ids = [...document.querySelectorAll<HTMLElement>('[data-message-id]')];
  expect(new Set(ids.map((row) => row.dataset.messageId)).size).toBe(2);
});

it('shows a tool call by the argument that names it, as it is written', () => {
  render(rowsOf([]));
  take([block({ kind: 'tool', name: 'Bash', callId: 'c1' })]);
  screen.getByText('Bash');
  take([block({ kind: 'tool', name: 'Bash', callId: 'c1', text: '{"command":"npm te' })]);
  screen.getByText('npm te');
  screen.getByText('Running');
});

it('takes a call to run from before the screen says its turn does until that turn ends', () => {
  const idle = { isLive: false, isAwake: true };
  const call = { kind: 'tool', name: 'Bash', callId: 'c1' } as const;
  const input = { title: 'npm test', command: null, text: { text: '', cut: 0 } };
  const recorded: ConversationEntry[] = [{ ...entry('e1'), blocks: [{ ...call, input }] }];
  const { rerender } = render(rowsOf([], idle));
  take([block({ ...call, row: 'e1' })]);
  screen.getByText('Running');
  rerender(rowsOf(recorded, idle));
  screen.getByText('Running');
  rerender(rowsOf(recorded));
  screen.getByText('Running');
  rerender(rowsOf(recorded, idle));
  screen.getByText('Stopped');
});

it('takes no call to run in a session that is gone', () => {
  render(rowsOf([], { isLive: false, isAwake: false }));
  take([block({ kind: 'tool', name: 'Bash', callId: 'c1', row: 'e1' })]);
  screen.getByText('Stopped');
});

const onLeave = vi.fn();

it('lists the subagents that run with their state, time and tokens', () => {
  vi.spyOn(Date, 'now').mockReturnValue(65_000);
  render(<SessionStrip taskId="t1" onLeave={onLeave} />);
  const agent = { name: null, type: 'Explore', description: 'Look around', startedAt: 5000 };
  take(
    [],
    [
      { ...agent, id: 'a1', status: 'running', tokens: 1500 },
      { ...agent, id: 'a2', status: 'waiting', name: 'scout', tokens: 0 },
    ],
  );
  const [first, second] = screen.getAllByRole('listitem');
  expect(first!.textContent).toBe('ExploreLook around1m 0s · 1.5k tokens');
  expect(second!.textContent).toBe('scoutLook aroundWaiting for its own subagents · 1m 0s');
  take([]);
  expect(screen.queryAllByRole('listitem')).toEqual([]);
  vi.restoreAllMocks();
});

it('lists the scripts that run and the artifacts, and opens the output of the one pressed', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(65_000);
  const showRunning = vi.fn(async () => ({ success: true, data: undefined }));
  const made = [
    { url: 'https://claude.ai/artifact/1', title: 'A map', isDetached: false },
    { url: 'https://claude.ai/artifact/2', title: 'A deck', isDetached: false },
  ];
  Object.assign(window, {
    electronAPI: withChannels({
      'conversation:artifacts': async () => ({ success: true, data: made }),
      'conversation:showRunning': showRunning,
    }),
  });
  render(<SessionStrip taskId="t1" onLeave={onLeave} />);
  await screen.findByRole('button', { name: /^A map/ });
  fireEvent.keyDown(screen.getByRole('button', { name: '1 more artifact' }), { key: 'Escape' });
  expect(onLeave).toHaveBeenCalledOnce();
  onLeave.mockClear();
  take(
    [],
    [],
    [
      {
        id: 's1',
        description: 'Dev server',
        command: 'pnpm dev\n--host',
        startedAt: 5000,
        watches: null,
      },
      { id: 's2', description: '', command: 'tsc -w', startedAt: null, watches: null },
      {
        id: 's3',
        description: 'live updates',
        command: '',
        startedAt: null,
        watches: 'https://claude.ai/artifact/1',
      },
    ],
  );
  // The watch on an artifact is a word on the artifact's own line.
  expect(screen.getAllByRole('listitem')).toHaveLength(3);
  screen.getByText('Live');
  screen.getByRole('button', { name: 'tsc -w Running' });
  fireEvent.click(screen.getByRole('button', { name: 'Dev server pnpm dev 1m 0s' }));
  expect(showRunning).toHaveBeenCalledWith({ taskId: 't1', words: 'pnpm dev\n--host' });
  const dev = screen.getByRole('button', { name: 'Dev server pnpm dev 1m 0s' });
  dev.focus();
  fireEvent.keyDown(dev, { key: 'ArrowDown' });
  const watch = screen.getByRole('button', { name: 'tsc -w Running' });
  expect(document.activeElement).toBe(watch);
  fireEvent.keyDown(watch, { key: 'Enter' });
  expect(showRunning).toHaveBeenLastCalledWith({ taskId: 't1', words: 'tsc -w' });
  fireEvent.keyDown(watch, { key: 'ArrowUp' });
  expect(onLeave).not.toHaveBeenCalled();
  fireEvent.keyDown(dev, { key: 'ArrowUp' });
  expect(onLeave).toHaveBeenCalledOnce();
  vi.restoreAllMocks();
});

it('names a watched artifact its conversation says nothing of by what another session called it', async () => {
  const url = 'https://claude.ai/artifact/7';
  Object.assign(window, {
    electronAPI: withChannels({
      'conversation:artifacts': async () => ({ success: true, data: [] }),
      'conversation:artifactTitle': async () => ({ success: true, data: 'How it works' }),
    }),
  });
  render(<SessionStrip taskId="t2" onLeave={onLeave} />);
  act(() =>
    takeLive('t2', {
      blocks: [],
      agents: [],
      scripts: [{ id: 'w', description: 'live', command: '', startedAt: null, watches: url }],
    }),
  );
  await screen.findByRole('button', { name: 'How it works Live' });
});

it('detaches an artifact from its menu, though a watch on it goes on', async () => {
  const url = 'https://claude.ai/artifact/8';
  let isDetached = false;
  const detach = vi.fn(async () => {
    isDetached = true;
    return { success: true, data: undefined };
  });
  Object.assign(window, {
    electronAPI: withChannels({
      'conversation:artifacts': async () => ({
        success: true,
        data: [{ url, title: 'A plan', isDetached }],
      }),
      'conversation:detachArtifact': detach,
    }),
  });
  render(<SessionStrip taskId="t3" onLeave={onLeave} />);
  act(() =>
    takeLive('t3', {
      blocks: [],
      agents: [],
      scripts: [{ id: 'w', description: 'live', command: '', startedAt: null, watches: url }],
    }),
  );
  const row = await screen.findByRole('button', { name: 'A plan Live' });
  fireEvent.keyDown(row, { key: 'ArrowDown' });
  expect(screen.queryByRole('menu')).toBeNull();
  fireEvent.keyDown(row, { key: 'Enter' });
  fireEvent.click(screen.getByRole('menuitem', { name: 'Detach from conversation' }));
  await waitFor(() => expect(screen.queryByRole('listitem')).toBeNull());
  expect(detach).toHaveBeenCalledWith({ taskId: 't3', url });
});
