// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { ClipboardWriteProvider } from '@renderer/ui/blocks';
import { Composer } from '../Composer';
import { Reply } from '../Reply';
import { draftOf, setDraft } from '../draftStore';
import { forgetWidgets, noteStopped, takeSaid } from '../widgetStore';

const REPLY = 'Try it:\n\n```widget\n<title>Rates</title><b>4</b>\n```\n\nDone.';
/** Each page main was asked to serve, by its name. */
let served: { version: string; isHeard?: boolean }[];
let see: () => void;

beforeEach(() => {
  served = [];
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
      }
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(async () => {
  cleanup();
  // A page is held a moment past its frame, for one that comes right back.
  await new Promise((done) => setTimeout(done));
  forgetWidgets();
  vi.unstubAllGlobals();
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
  act(() => noteStopped([served[0]!.version, 'a file']));
  expect(frame()).toBeNull();
  await act(async () => fireEvent.click(screen.getByText('Run again')));
  expect(frame()).not.toBeNull();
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

it('starts its page again', async () => {
  show();
  await seen();
  const page = frame();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Start it again' })));
  expect(frame()).not.toBeNull();
  expect(frame()).not.toBe(page);
});
