// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi, type MockInstance } from 'vitest';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { focus } from '@renderer/state/keyboard';
import { ClipboardWriteProvider } from '@renderer/ui/blocks';
import { Composer } from '../Composer';
import { Reply } from '../Reply';
import { LivePagesHost } from '../LivePagesHost';
import { draftOf, setDraft } from '../draftStore';
import { endAll, endStopped, letGoOf, watchKeyboard } from '../livePages';
import * as widgetPage from '../widgetPage';
import { forgetWidgets, noteStopped, openLarge, takeSaid } from '../widgetStore';

const REPLY = 'Try it:\n\n```widget\n<title>Rates</title><b>4</b>\n```\n\nDone.';
/** Each page main was asked to serve, by its name. */
let served: { version: string; isHeard?: boolean }[];
let see: () => void;
/** Each widget's `see`, for a reply with more than one. */
let all: (() => void)[];
let open: MockInstance<typeof window.open>;

beforeEach(() => {
  open = vi.spyOn(window, 'open').mockReturnValue(null);
  // happy-dom has none. A frame that is moved so runs on, which is the browser's to keep.
  Element.prototype.moveBefore ??= function (this: Element, node, child) {
    if (!node.isConnected || !this.isConnected) throw new DOMException('not in the document');
    this.insertBefore(node, child);
  };
  served = [];
  all = [];
  setDraft('t1', '');
  window.electronAPI = makeElectronApiMock({
    'editor:servePage': (page: { version: string }) => {
      const address = `dash-page://${served.push(page)}/`;
      return Promise.resolve({ success: true, data: { address } });
    },
    'editor:dropPage': () => {},
  }) as unknown as typeof window.electronAPI;
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(told: (entries: { isIntersecting: boolean }[]) => void) {
        see = () => told([{ isIntersecting: true }]);
        all.push(see);
      }
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(async () => {
  act(endAll);
  cleanup();
  // A page is held a moment past its frame, for one that comes right back.
  await new Promise((done) => setTimeout(done));
  forgetWidgets();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The app's, which stays as a conversation comes and goes. */
beforeEach(async () => {
  // Its frames come in a chunk of their own.
  await import('../PageFrame');
  render(<LivePagesHost />);
});

const show = (text = REPLY, isGrowing = false) =>
  render(
    <ClipboardWriteProvider value={() => {}}>
      <Reply taskId="t1" text={{ text, cut: 0 }} at={0} isGrowing={isGrowing} />
    </ClipboardWriteProvider>,
  );
const frame = () => screen.queryByTitle<HTMLIFrameElement>('Rates');
const seen = () => act(async () => see());
const say = (said: object) =>
  act(async () => takeSaid(served[0]!.version, 'dash-page://1/', JSON.stringify(said)));

it('starts a widget once it is seen, sandboxed and heard', async () => {
  show();
  expect(served).toEqual([]);
  await seen();
  expect(served).toMatchObject([{ isHeard: true }]);
  expect(frame()?.getAttribute('sandbox')).toBe('allow-scripts');
  expect(document.body.textContent).toContain('Done.');
});

it('keeps its room while its page is not drawn yet, so the conversation holds still', () => {
  show();
  act(() => see());
  expect(frame()).toBeNull();
  const room = document.querySelector<HTMLElement>('[style*="--page-height"]');
  expect(room?.style.getPropertyValue('--page-height')).toBe('160px');
  expect(room?.className).toContain('min-h-(--page-height)');
});

it('runs nothing while the widget is written, and shows the code of one never finished', () => {
  const half = '```widget\n<b>half';
  const { unmount } = show(half, true);
  expect(document.body.textContent).toContain('Writing a widget');
  unmount();
  show(half);
  expect(document.body.textContent).toContain('<b>half');
  expect(served).toEqual([]);
});

it('is as high as its page says, up to a most', async () => {
  show();
  await seen();
  await say({ dash: 'height', height: 300 });
  expect(frame()?.getAttribute('height')).toBe('300');
  await say({ dash: 'height', height: 5_000 });
  expect(frame()?.getAttribute('height')).toBe('960');
});

it('puts a draft in the box only from the page the person is in, which keeps the keyboard', async () => {
  show();
  render(<Composer taskId="t1" cwd="/w" busy={false} queued={false} mode={null} />);
  await seen();
  setDraft('t1', 'My own words');
  await say({ dash: 'draft', text: 'Use 4 %' });
  expect(draftOf('t1')).toBe('My own words');
  frame()!.tabIndex = 0;
  frame()!.focus();
  await say({ dash: 'draft', text: 'Use 4 %' });
  const box = screen.getByLabelText<HTMLTextAreaElement>('Message to Claude');
  expect(box.value).toBe('My own words\nUse 4 %');
  expect(document.activeElement).toBe(frame());
});

it('says that it was stopped, and runs again when asked', async () => {
  show();
  await seen();
  await say({ dash: 'fields', fields: [['input|text|rate||0', '4 %']] });
  const stop = () =>
    act(() => {
      noteStopped([served[0]!.version, 'a file']);
      endStopped([served[0]!.version, 'a file']);
    });
  stop();
  expect(frame()).toBeNull();
  await act(async () => fireEvent.click(screen.getByText('Run again')));
  expect(await loaded()).toContainEqual({
    dash: 'fields',
    fields: [['input|text|rate||0', '4 %']],
  });
  stop();
  await act(async () => fireEvent.click(screen.getByText('Start afresh')));
  expect(await loaded()).not.toContainEqual(expect.objectContaining({ dash: 'fields' }));
});

/** What the page in the frame is told as it loads. */
async function loaded(): Promise<unknown[]> {
  const post = vi.fn();
  Object.defineProperty(frame(), 'contentWindow', { value: { postMessage: post } });
  await act(async () => fireEvent.load(frame()!));
  return post.mock.calls.map(([message]) => message as unknown);
}

const parked = () => frame()?.closest('[aria-hidden=true]') !== null;

it('runs on out of sight as its task is left, and is there at once when it is come back to', async () => {
  const { unmount } = show();
  await seen();
  const page = frame();
  page!.tabIndex = 0;
  page!.focus();
  await act(async () => unmount());
  expect(frame()).toBe(page);
  expect(parked()).toBe(true);
  // What is typed next is not for a page nobody sees.
  expect(document.activeElement).not.toBe(page);
  // Nor may the page take it back, by the click it had.
  expect(open).toHaveBeenCalledWith('about:blank');
  show();
  expect(frame()).toBe(page);
  expect(parked()).toBe(false);
});

it('is the same page as it is opened large and closed again', async () => {
  show();
  await seen();
  const page = frame();
  fireEvent.click(screen.getByRole('button', { name: 'Open large' }));
  expect(frame()).toBe(page);
  expect(screen.getByRole('dialog').contains(page)).toBe(true);
  act(() => openLarge(null));
  expect(frame()).toBe(page);
  expect(parked()).toBe(false);
});

it('ends the page longest out of sight past a most, and fills its fields in again', async () => {
  const reply = (n: number) => REPLY.replace('4', String(n));
  const leave = async (n: number) => {
    const { unmount } = show(reply(n));
    await seen();
    unmount();
  };
  await leave(0);
  const fields = [['input|text|rate||0', '4 %']];
  await say({ dash: 'fields', fields });
  for (let n = 1; n <= 8; n++) await leave(n);
  expect(screen.queryAllByTitle('Rates')).toHaveLength(8);
  for (const rest of screen.queryAllByTitle('Rates')) rest.title = 'Another';
  show(reply(0));
  await seen();
  expect(await loaded()).toContainEqual({ dash: 'fields', fields });
});

it('lets go of the pages of a task that is gone', async () => {
  const { unmount } = show();
  await seen();
  unmount();
  act(() => letGoOf((taskId) => taskId === 't2'));
  expect(frame()).not.toBeNull();
  act(() => letGoOf((taskId) => taskId === 't1'));
  expect(frame()).toBeNull();
});

it('is a message of its own, and the reply has one time', async () => {
  show();
  await seen();
  const messages = [...document.querySelectorAll('[data-slot=message]')];
  expect(messages.map((message) => !!message.querySelector('iframe'))).toEqual([
    false,
    true,
    false,
  ]);
  expect(document.querySelectorAll('time')).toHaveLength(1);
});

it('keeps its page while it is folded, and folded as it is drawn anew', async () => {
  const { unmount } = show();
  await seen();
  const page = frame();
  const title = () => screen.getByRole('button', { name: 'Rates' });
  fireEvent.click(title());
  expect(title().getAttribute('aria-expanded')).toBe('false');
  expect(frame()).toBe(page);
  unmount();
  show();
  expect(title().getAttribute('aria-expanded')).toBe('false');
});

it('starts its page again, with nothing filled in', async () => {
  show();
  await seen();
  await say({ dash: 'fields', fields: [['input|text|rate||0', '4 %']] });
  const page = frame();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Start it again' })));
  expect(frame()).not.toBeNull();
  expect(frame()).not.toBe(page);
  expect(await loaded()).not.toContainEqual(expect.objectContaining({ dash: 'fields' }));
});

it('starts both of two alike again, as they go by one name', async () => {
  show(`${REPLY}\n\n${REPLY}`);
  await act(async () => all.forEach((seeOne) => seeOne()));
  const pages = screen.getAllByTitle('Rates');
  expect(pages).toHaveLength(2);
  const [first] = screen.getAllByRole('button', { name: 'Start it again' });
  await act(async () => fireEvent.click(first!));
  expect(screen.getAllByTitle('Rates')).toHaveLength(2);
  for (const page of screen.getAllByTitle('Rates')) expect(pages).not.toContain(page);
});

it('fails by itself, as no area of the app is around it', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(widgetPage, 'widgetDocument').mockImplementation(() => {
    throw new Error('Drawing it failed');
  });
  show();
  await seen();
  expect(document.body.textContent).toContain('This page hit a problem');
  expect(document.body.textContent).toContain('Done.');
});

/** The page takes the focus by itself, which tells the window alone. */
const grab = async () => {
  frame()!.tabIndex = 0;
  frame()!.focus();
  fireEvent.blur(window);
  await act(async () => void (await new Promise((done) => setTimeout(done, 5))));
};

it('gives the keyboard back when it takes it once its task is left', async () => {
  const stop = watchKeyboard();
  const { unmount } = show();
  await seen();
  await grab();
  expect(document.activeElement).toBe(frame());
  await act(async () => unmount());
  const heal = vi.spyOn(focus, 'heal');
  await grab();
  expect(document.activeElement).not.toBe(frame());
  // Dash has it then, not nothing.
  expect(heal).toHaveBeenCalled();
  stop();
});

it('has no keyboard while it is folded, but while it is open large', async () => {
  const stop = watchKeyboard();
  show();
  await seen();
  await grab();
  fireEvent.click(screen.getByRole('button', { name: 'Rates' }));
  expect(document.activeElement).not.toBe(frame());
  await grab();
  expect(document.activeElement).not.toBe(frame());
  fireEvent.click(screen.getByRole('button', { name: 'Open large' }));
  await grab();
  expect(document.activeElement).toBe(frame());
  await act(async () => openLarge(null));
  expect(document.activeElement).not.toBe(frame());
  stop();
});

it('drafts nothing from out of sight', async () => {
  const { unmount } = show();
  await seen();
  await act(async () => unmount());
  await grab();
  await say({ dash: 'draft', text: 'Use 4 %' });
  expect(draftOf('t1')).toBe('');
  show();
  await grab();
  fireEvent.click(screen.getByRole('button', { name: 'Rates' }));
  await grab();
  await say({ dash: 'draft', text: 'Use 4 %' });
  expect(draftOf('t1')).toBe('');
});
