// @vitest-environment happy-dom
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ContextReport, ConversationRow } from '@shared/conversation/transcript';
import type { Task } from '@shared/types';
import { ClipboardWriteProvider } from '@renderer/ui/blocks';

/* What a row gives back: its text copied as it was written, or quoted in the next message. */

const h = vi.hoisted(() => ({
  write: vi.fn(),
  request: vi.fn(
    (channel: string, _asked: unknown): Promise<unknown> =>
      Promise.resolve(channel === 'conversation:taskOfSession' ? 'main' : { found: 'nothing' }),
  ),
}));
vi.mock('@renderer/platform', async (original) => ({
  ...(await original<object>()),
  writeClipboard: h.write,
  ipc: () => ({ getHomeDir: () => '/Users/me' }),
  request: h.request,
}));

const { ConversationRowView } = await import('../ConversationRowView');
const { draftOf, useDrafts } = await import('../draftStore');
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
  useDrafts.setState({}, true);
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

  it('of yours shows the Markdown in it', async () => {
    const text = 'Is **this** `right`?\n\n```python\ndef f(x: str): ...\n```\n> no\n\n1. one';
    // Awaited, as the code in it waits for its grammars.
    const { container } = await act(async () =>
      show({ id: '1:0', at: 0, kind: 'you', text: whole(text), images: 0 }),
    );
    expect(screen.getByText('this').tagName).toBe('STRONG');
    expect(screen.getByText('right').tagName).toBe('CODE');
    expect(container.querySelector('pre')?.textContent).toBe('def f(x: str): ...');
    expect((await screen.findByText('def')).closest('pre')).toBeTruthy();
    expect(container.querySelector('blockquote')?.textContent).toBe('no');
    expect(container.querySelector('ol')?.textContent).toBe('one');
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

  it('closes from its foot too, which gives the keyboard back to its line', async () => {
    show(bash('pnpm test'));
    const line = screen.getByRole('button', { name: /Bash/ });
    // Awaited, as the command in it waits for its grammar.
    await act(async () => void fireEvent.click(line));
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

describe('what a command answered', () => {
  const answer = (text: string) =>
    show({ id: '1:0', at: null, kind: 'output', of: 'command', text: whole(text) });

  it('reads as text, but for what lines up only in the terminal', () => {
    const { container } = answer('Available styles:\n- default\n- Concise');
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'default',
      'Concise',
    ]);
    expect(container.querySelector('pre')).toBeNull();
    answer('Usage: /style <style>, or `/style <name>`');
    expect(screen.getByText(/^Usage/).textContent).toBe('Usage: /style <style>, or /style <name>');
    const tree = '├ one\n└ two';
    expect(answer(tree).container.querySelector('pre')?.textContent).toBe(tree);
  });
});

describe('what fills the context', () => {
  const part = { name: 'System prompt', tokens: '6k', share: 15, items: [] };
  const context = (report: ContextReport | null) =>
    show({ id: '1:0', at: null, kind: 'context', text: whole('Almost **full**.'), report });

  it('is a line for each part, which opens to what is in it', () => {
    context({
      used: '40k',
      total: '400k',
      share: 10,
      parts: [
        {
          ...part,
          name: 'Memory files',
          items: [{ name: '/repo/CLAUDE.md', source: 'Project', tokens: '34k' }],
        },
        part,
      ],
      onDemand: [
        {
          ...part,
          name: 'MCP tools',
          items: [{ name: 'github', source: '35 tools', tokens: '20.8k' }],
        },
      ],
      free: '327k',
      buffer: '33k',
    });
    expect(screen.getByRole('meter', { name: '40k of 400k tokens in the context' })).toBeTruthy();
    expect(screen.getByText('327k free · 33k kept for auto-compact')).toBeTruthy();
    expect(screen.getByText('System prompt')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Memory files/ }));
    expect(screen.getByText('CLAUDE.md')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^MCP tools/ }));
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'CLAUDE.mdProject34k',
      'github35 tools20.8k',
    ]);
  });

  it('shows as it was written where Claude Code tells it another way', () => {
    context(null);
    expect(screen.getByText('full').tagName).toBe('STRONG');
  });
});

describe('what Claude put to the person', () => {
  const ended = { kind: 'result', callId: 'a', taskId: null, outcome: 'done' } as const;
  const call = (name: string, input: object, result: object) =>
    ({
      ...bash(''),
      name,
      input: { title: '', command: null, text: whole('the arguments'), ...input },
      result: { ...ended, output: whole('told to Claude'), patches: [], ...result },
    }) as ConversationRow;

  it('shows the answers on its line, and each under its question', () => {
    const questions = [{ name: 'Colour', text: 'Which colour?' }];
    const answers = [{ question: 'Which colour?', text: 'Red', note: 'a dark one' }];
    show(call('AskUserQuestion', { questions }, { answers }));
    fireEvent.click(screen.getByRole('button', { name: /Question.*Colour: Red/ }));
    expect(screen.getByRole('term').textContent).toBe('Which colour?');
    expect(screen.getByRole('definition').textContent).toBe('Reda dark one');
    expect(screen.queryByText('told to Claude')).toBeNull();
  });

  it('shows the plan as it was approved, and what a no came with', () => {
    const plan = whole('# Replay\n\nDo it');
    const { unmount } = show(call('ExitPlanMode', { plan }, { plan: whole('# Replay\n\nMine') }));
    fireEvent.click(screen.getByRole('button', { name: /Plan.*Replay/ }));
    expect(screen.getByText('Mine')).toBeTruthy();
    expect(screen.queryByText('told to Claude')).toBeNull();
    unmount();
    show(call('ExitPlanMode', { plan }, { outcome: 'declined' }));
    fireEvent.click(screen.getByRole('button', { name: /Plan.*Replay/ }));
    expect(screen.getByText('told to Claude')).toBeTruthy();
  });
});

describe('where a copied conversation goes on', () => {
  it('names the task it was copied from, and goes there', async () => {
    const { useProjects } = await import('@renderer/state/projects');
    const selectTask = vi.fn();
    const main = { id: 'main', projectId: 'p1', name: 'The plan', archivedAt: null } as Task;
    useProjects.setState({ tasksByProject: { p1: [main] }, selectTask });
    show({ id: '1:copied', at: null, kind: 'copied', sessionId: 's1' });
    fireEvent.click(await screen.findByRole('button', { name: 'The plan' }));
    expect(selectTask).toHaveBeenCalledWith('p1', 'main');
  });
});
