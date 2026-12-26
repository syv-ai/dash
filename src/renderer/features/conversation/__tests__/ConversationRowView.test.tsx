// @vitest-environment happy-dom
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationRow } from '@shared/conversation';
import { ClipboardWriteProvider } from '@renderer/ui/blocks';

/* What a row gives back: its text copied as it was written, or quoted in the next message. */

const h = vi.hoisted(() => ({ write: vi.fn() }));
vi.mock('@renderer/platform', async (original) => ({
  ...(await original<object>()),
  writeClipboard: h.write,
  ipc: () => ({ getHomeDir: () => '/Users/me' }),
}));

const { ConversationRowView } = await import('../ConversationRowView');
const { draftOf, useDocks } = await import('../dockStore');

const whole = (text: string) => ({ text, cut: 0 });
const show = (row: ConversationRow, isLive = false) =>
  render(
    <ClipboardWriteProvider value={h.write}>
      <ConversationRowView row={row} taskId="t1" cwd="/repo" isLive={isLive} isAwake />
    </ClipboardWriteProvider>,
  );

const bash = (command: string): ConversationRow => ({
  id: '1:0',
  at: null,
  kind: 'tool',
  callId: 'a',
  name: 'Bash',
  input: { title: command, command: whole(command), text: whole('') },
  result: null,
  isOver: false,
  task: null,
});

beforeEach(() => {
  vi.clearAllMocks();
  useDocks.setState({ drafts: {} });
});

describe('a message', () => {
  const said = 'Use **this**, then that.';
  const message: ConversationRow = { id: '1:0', at: 0, kind: 'claude', text: whole(said) };

  it('is copied and quoted whole, as it was written, when nothing in it is selected', () => {
    show(message);
    fireEvent.contextMenu(screen.getByText('this'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy message' }));
    expect(h.write).toHaveBeenCalledWith(said);
    fireEvent.contextMenu(screen.getByText('this'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Quote message' }));
    expect(draftOf('t1')).toBe(`> ${said}\n\n`);
  });

  it('is quoted by the text selected in it', () => {
    show(message);
    const word = screen.getByText('this');
    window.getSelection()!.selectAllChildren(word);
    fireEvent.pointerDown(word, { button: 2 });
    fireEvent.contextMenu(word);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Quote' }));
    expect(draftOf('t1')).toBe('> this\n\n');
  });
});

describe('a shell command', () => {
  it('shows a line for each step, and copies as it was given', () => {
    const { container } = show(bash('cd app && pnpm test'));
    fireEvent.click(screen.getByRole('button', { name: /Bash/ }));
    expect(container.querySelector('pre')!.textContent).toBe('cd app &&\npnpm test');
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(h.write).toHaveBeenCalledWith('cd app && pnpm test');
  });

  it('says it runs only while Claude is in its turn', () => {
    const { unmount } = show(bash('sleep 9'), true);
    expect(screen.getByRole('button').textContent).toContain('Running');
    unmount();
    show(bash('sleep 9'));
    expect(screen.getByRole('button').textContent).toContain('Stopped');
  });
});
