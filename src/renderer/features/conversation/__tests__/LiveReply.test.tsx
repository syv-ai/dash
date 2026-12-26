// @vitest-environment happy-dom
import { act, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { ConversationEntry } from '@shared/conversation';
import type { LiveAgent, LiveBlockUpdate } from '@shared/live';
import { withChannels } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { LiveReply } from '../LiveReply';
import { dropLive, takeLive } from '../liveStore';
import { SubagentStrip } from '../SubagentStrip';

const block = (part: Partial<LiveBlockUpdate>): LiveBlockUpdate => ({
  ...{ id: 1, kind: 'text', name: null, callId: null, row: null, from: 0, text: '' },
  ...part,
});
const entry = (id: string): ConversationEntry => ({
  ...{ id, parent: null, message: null, at: null, blocks: [] },
});
const take = (blocks: LiveBlockUpdate[], agents: LiveAgent[] = []) =>
  act(() => takeLive('t1', { blocks, agents }));

beforeEach(() => {
  Object.assign(window, { electronAPI: withChannels({ getHomeDir: () => '/home/me' }) });
  dropLive('t1');
});

it('shows the reply grow, and gives way to its row the moment the entry is there', () => {
  const reply = (entries: ConversationEntry[]) => (
    <LiveReply taskId="t1" entries={entries} cwd="/p" isLive />
  );
  const { container, rerender } = render(reply([]));
  take([block({ text: 'Hello ' })]);
  take([block({ from: 6, text: '**you**' })]);
  expect(container.querySelector('[data-row=claude] .type-prose')?.textContent).toBe('Hello you');
  // Recorded, while the file is yet to be read: it stays.
  take([block({ from: 13, row: 'e1' })]);
  rerender(reply([entry('e0')]));
  expect(container.querySelector('[data-row=claude] .type-prose')?.textContent).toBe('Hello you');
  rerender(reply([entry('e0'), entry('e1')]));
  expect(container.textContent).toBe('');
});

it('shows a tool call by the argument that names it, as it is written', () => {
  render(<LiveReply taskId="t1" entries={[]} cwd="/p" isLive />);
  take([block({ kind: 'tool', name: 'Bash', callId: 'c1' })]);
  screen.getByText('Bash');
  take([block({ kind: 'tool', name: 'Bash', callId: 'c1', text: '{"command":"npm te' })]);
  screen.getByText('npm te');
  screen.getByText('Running');
});

it('lists the subagents that run with their state, time and tokens', () => {
  vi.spyOn(Date, 'now').mockReturnValue(65_000);
  render(<SubagentStrip taskId="t1" />);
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
