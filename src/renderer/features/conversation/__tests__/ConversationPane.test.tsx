// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Dock } from '@shared/conversation/dock';

/* Where the keyboard is in a conversation while its session attaches, and once it has. */

vi.mock('@renderer/platform', async (actual) => ({
  ...(await actual<typeof import('@renderer/platform')>()),
  request: vi.fn(() => Promise.resolve(null)),
}));

const { ConversationPane } = await import('../ConversationPane');
const { takeDock, useDocks } = await import('../dockStore');
const { focus } = await import('@renderer/state/keyboard');

const compose: Dock = {
  kind: 'compose',
  busy: false,
  queued: false,
  mode: null,
  promptComing: false,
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
