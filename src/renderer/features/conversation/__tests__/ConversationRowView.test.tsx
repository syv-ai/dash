// @vitest-environment happy-dom
import { act, fireEvent, render, screen } from '@testing-library/react';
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
const { useRuntime } = await import('@renderer/state/runtime');
const { useUi } = await import('@renderer/state/ui');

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

  it('closes from its foot too, which gives the keyboard back to its line', () => {
    show(bash('pnpm test'));
    const line = screen.getByRole('button', { name: /Bash/ });
    fireEvent.click(line);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(line.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(line);
  });

  it('says it runs only while Claude is in its turn', () => {
    const { unmount } = show(bash('sleep 9'), true);
    screen.getByRole('button', { name: 'Bash sleep 9 Running' });
    unmount();
    show(bash('sleep 9'));
    screen.getByRole('button', { name: 'Bash sleep 9 Stopped' });
  });
});

describe('word that Remote Control is on', () => {
  const link = 'https://claude.ai/code/session_now';
  const notice = (url: string): ConversationRow => ({
    id: '1:0',
    at: null,
    kind: 'notice',
    text: `/remote-control is active · Continue here, on your phone, or at ${url}`,
    detail: null,
  });
  const code = () => screen.queryByRole('button', { name: 'Show QR code' });

  beforeEach(() => {
    useRuntime.setState({ remoteControlStates: {} });
    useUi.setState({ remoteControlModalPtyId: null });
  });

  it("offers the link's QR code once the link is known to work", () => {
    show(notice(link));
    expect(code()).toBeNull();
    act(() => useRuntime.setState({ remoteControlStates: { t1: { url: link } } }));
    fireEvent.click(code()!);
    expect(useUi.getState().remoteControlModalPtyId).toBe('t1');
  });

  it('offers none by an earlier link, whose code would be of another', () => {
    useRuntime.setState({ remoteControlStates: { t1: { url: link } } });
    show(notice('https://claude.ai/code/session_before'));
    expect(code()).toBeNull();
  });
});
