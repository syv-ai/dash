// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ConversationEntry, ConversationPage } from '@shared/conversation/transcript';

/* How much of a long conversation is drawn: its last rows, and more as the person goes up. */

let page: ConversationPage | null;
vi.mock('../store', async (actual) => ({
  ...(await actual<typeof import('../store')>()),
  useConversation: () => ({ page, error: null }),
  showEarlier: vi.fn(),
}));
const drawn = vi.hoisted(() => vi.fn());
vi.mock('../ConversationRowView', () => ({
  ConversationRowView: ({ row }: { row: { id: string } }) => {
    drawn(row.id);
    return row.id === 'e10:0' ? <RowFold title="A call">What it gave</RowFold> : null;
  },
}));

const { RowFold } = await import('../RowFold');
const { ConversationPane } = await import('../ConversationPane');
const { showEarlier } = await import('../store');
const { useWidgets } = await import('../widgetStore');

const says = (n: number): ConversationEntry => ({
  ...{ id: `e${n}`, parent: null, message: `m${n}`, at: null, copiedFrom: null },
  blocks: [{ kind: 'claude', text: { text: `Row ${n}`, cut: 0 } }],
});
const range = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, i) => says(from + i));
const pageOf = (entries: ConversationEntry[], start = 0): ConversationPage => ({
  ...{ sessionId: 's', entries, start, end: 1 },
});

/** The person comes near what is drawn first; nobody hears of it where nothing is left to draw. */
let comeNear: (() => void) | null;
beforeEach(() => {
  comeNear = null;
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(private readonly told: (entries: { isIntersecting: boolean }[]) => void) {}
      observe() {
        comeNear = () => this.told([{ isIntersecting: true }]);
      }
      disconnect() {
        comeNear = null;
      }
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  getSelection()?.removeAllRanges();
});

const pane = () => <ConversationPane taskId="t" cwd="/w" />;
const shown = () => {
  const ids = [...document.querySelectorAll<HTMLElement>('[data-message-id]')].map(
    (row) => row.dataset.messageId,
  );
  return [ids[0], ids.at(-1), ids.length];
};
const near = () => act(async () => comeNear!());
const scroller = () => screen.getByRole('region', { name: 'Conversation' });
/** The pane is taller than its rows here, so being up in it is a matter of being told so. */
const goUp = async () => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 100, 5000),
  );
  fireEvent.wheel(scroller(), { deltaY: -10 });
  await act(async () => void fireEvent.scroll(scroller()));
};
const backAtEnd = async () => {
  vi.restoreAllMocks();
  await act(async () => void fireEvent.scroll(scroller()));
};

it('opens with its last rows, and draws those above as the person comes near', async () => {
  page = pageOf(range(0, 250));
  render(pane());
  expect(shown()).toEqual(['e150:0', 'e249:0', 100]);
  await near();
  expect(shown()).toEqual(['e50:0', 'e249:0', 200]);
  await near();
  expect(shown()).toEqual(['e0:0', 'e249:0', 250]);
  expect(comeNear).toBeNull();
  expect(screen.queryByRole('button', { name: 'Show earlier messages' })).toBeNull();
});

it('keeps its first row where more is read before it, and reads that only when asked', async () => {
  page = pageOf(range(300, 350), 9);
  const { rerender } = render(pane());
  const more = () => fireEvent.click(screen.getByRole('button', { name: 'Show earlier messages' }));
  more();
  expect(showEarlier).toHaveBeenCalledOnce();
  page = pageOf(range(0, 350));
  rerender(pane());
  expect(shown()).toEqual(['e300:0', 'e349:0', 50]);
  more();
  expect(showEarlier).toHaveBeenCalledOnce();
  expect(shown()).toEqual(['e200:0', 'e349:0', 150]);
});

it('lets go of rows far above as it writes on at its end, but not from under the person', async () => {
  page = pageOf(range(0, 300));
  const { rerender } = render(pane());
  await near();
  await near();
  expect(shown()).toEqual(['e0:0', 'e299:0', 300]);
  await goUp();
  const writeOn = (to: number) => {
    page = pageOf(range(0, to));
    rerender(pane());
  };
  writeOn(301);
  expect(shown()).toEqual(['e0:0', 'e300:0', 301]);

  getSelection()!.selectAllChildren(scroller());
  await backAtEnd();
  expect(shown()).toEqual(['e0:0', 'e300:0', 301]);
  getSelection()!.removeAllRanges();
  useWidgets.setState({ large: 'a widget' });
  writeOn(302);
  expect(shown()).toEqual(['e0:0', 'e301:0', 302]);
  await act(async () => useWidgets.setState({ large: null }));
  expect(shown()).toEqual(['e202:0', 'e301:0', 100]);
});

it('has rows that come back above simply there, those that came since it opened too', async () => {
  page = pageOf(range(0, 100));
  const { rerender } = render(pane());
  page = pageOf(range(0, 301));
  rerender(pane());
  expect(shown()).toEqual(['e201:0', 'e300:0', 100]);
  await near();
  const coming = [...document.querySelectorAll<HTMLElement>('.animate-row-in')];
  expect(coming.every((row) => Number(row.dataset.messageId!.slice(1, -2)) >= 201)).toBe(true);
});

it('opens anew at its end where a rewind took its first row back', () => {
  page = pageOf(range(0, 250));
  const { rerender } = render(pane());
  page = pageOf(range(0, 120));
  rerender(pane());
  expect(shown()).toEqual(['e20:0', 'e119:0', 100]);
});

it('has a call the person opened still open once its row is drawn anew', async () => {
  page = pageOf(range(0, 300));
  const { rerender } = render(pane());
  await near();
  await near();
  const call = () => screen.queryByRole('button', { name: /^A call/ });
  fireEvent.click(call()!);
  page = pageOf(range(0, 301));
  rerender(pane());
  expect(call()).toBeNull();
  await near();
  await near();
  expect(call()!.getAttribute('aria-expanded')).toBe('true');
  screen.getByText('What it gave');
});

it('has only what comes at its end read out, not the rows drawn above', async () => {
  page = pageOf(range(0, 250));
  const { rerender } = render(pane());
  await near();
  page = pageOf(range(0, 251));
  rerender(pane());
  const read = [
    ...document.querySelectorAll<HTMLElement>('[data-message-id]:not([aria-live=off])'),
  ];
  expect(read.map((row) => row.dataset.messageId)).toEqual(['e250:0']);
});
