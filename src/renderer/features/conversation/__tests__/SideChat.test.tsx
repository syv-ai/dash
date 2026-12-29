// @vitest-environment happy-dom
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { ChatTurn, Panel } from '@shared/conversation/panel';
import { ClipboardWriteProvider } from '@renderer/ui/blocks';

const actOn = vi.hoisted(() =>
  vi.fn((_taskId: string, _rev: number, _action: unknown) => Promise.resolve(true)),
);
vi.mock('../dockStore', () => ({ actOn }));

const { SideChat } = await import('../SideChat');
const { followPanel } = await import('../panelDraftStore');

const HINTS: Panel['hints'] = [
  { chord: 'ctrl+x f', action: 'fork', does: 'fork' },
  { chord: 'ctrl+x x', action: 'close', does: 'close' },
];
const view = (...turns: ChatTurn[]) => {
  const panel: Panel = {
    ...{ fidelity: 'parsed', title: 'Side chat: rivers', from: null, tabs: [], onTabs: false },
    ...{ isPrompt: false, input: { kind: 'text', value: '' }, items: [], hints: HINTS },
    ...{ announced: [], raw: [], cursor: null, over: null },
  };
  return (
    <ClipboardWriteProvider value={() => {}}>
      <SideChat taskId="t1" rev={4} panel={panel} chat={{ turns, notice: null }} />
    </ClipboardWriteProvider>
  );
};
const field = () => screen.getByLabelText<HTMLTextAreaElement>('Ask in the side chat');
const ask = async (text: string) => {
  fireEvent.change(field(), { target: { value: text } });
  await act(async () => void fireEvent.keyDown(field(), { key: 'Enter' }));
};
const asked = { do: 'enter', text: 'which is longest?' };

beforeEach(() => {
  actOn.mockClear();
  followPanel('t1', {
    ...{ kind: 'compose', busy: false, queued: false, mode: null, promptComing: false, pane: null },
    ...{ draft: '', pasted: [] },
  });
});

it('asks with Enter, its field free for the next, and keeps what was said before', async () => {
  const { rerender } = render(view({ question: 'name a river', answer: 'The Nile.' }));
  await ask('which is longest?');
  expect(actOn).toHaveBeenLastCalledWith('t1', 4, asked);
  expect(field().value).toBe('');
  rerender(view({ question: 'which is longest?', answer: 'That one.' }));
  screen.getByText('The Nile.');
  screen.getByText('That one.');
});

it('has an answer in paragraphs, its lists marked, and what looks like Markdown as it is', () => {
  render(view({ question: 'how?', answer: 'Two steps:\n\n- a <b> tag\n- 2 * 3 * 4' }));
  screen.getByText('Two steps:');
  screen.getByText(/^• a <b> tag\s• 2 \* 3 \* 4$/);
});

it('waits for an answer before the next question, which is kept', async () => {
  const { rerender } = render(view({ question: 'name a river', answer: null }));
  screen.getByText('Answering…');
  await ask('which is longest?');
  expect(actOn).not.toHaveBeenCalled();
  rerender(view({ question: 'name a river', answer: 'The Nile.' }));
  expect(field().value).toBe('which is longest?');
});

it('gives back a question that was not taken', async () => {
  render(view({ question: 'name a river', answer: 'The Nile.' }));
  actOn.mockResolvedValueOnce(false);
  await ask('which is longest?');
  expect(field().value).toBe('which is longest?');
});

it('closes with its button even while an answer is written, which Escape only stops', () => {
  render(view({ question: 'name a river', answer: null }));
  fireEvent.keyDown(field(), { key: 'Escape' });
  expect(actOn).toHaveBeenLastCalledWith('t1', 4, { do: 'cancel' });
  fireEvent.click(screen.getByRole('button', { name: 'Close the side chat' }));
  expect(actOn).toHaveBeenLastCalledWith('t1', 4, { do: 'press', chord: 'ctrl+x x' });
});
