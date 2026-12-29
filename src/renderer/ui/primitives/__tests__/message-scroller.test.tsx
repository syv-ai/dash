// @vitest-environment happy-dom
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

/** The controls that hold a place among the shortcut hints, as every tooltip's does while it is there. */
const hinted = new Set<Element>();
vi.mock('../shortcut-hints', () => ({
  useShortcutTarget: () => (el: Element | null) => {
    if (!el) return undefined;
    hinted.add(el);
    return () => void hinted.delete(el);
  },
}));

import { MessageScroller, MessageScrollerItem } from '../message-scroller';

/* The library's own rules on a pane laid out by hand: rows one under another in
   a view 100 px high. Whether Chromium agrees is the smoke run's. */

let view = 100;
/** Each row's height, by its id. */
let heights: Record<string, number> = {};
const observers = new Set<{ tell: () => void; targets: Set<Element> }>();
/** What a layout tells whoever watches a size. */
const report = () => observers.forEach(({ tell }) => tell());

vi.stubGlobal(
  'ResizeObserver',
  class {
    readonly targets = new Set<Element>();
    readonly tell: () => void;
    constructor(callback: (entries: { target: Element; contentRect: DOMRect }[]) => void) {
      this.tell = () => {
        const seen = [...this.targets].filter((target) => target.isConnected);
        callback(seen.map((target) => ({ target, contentRect: target.getBoundingClientRect() })));
      };
      observers.add(this);
    }
    observe(target: Element) {
      this.targets.add(target);
    }
    unobserve(target: Element) {
      this.targets.delete(target);
    }
    disconnect() {
      this.targets.clear();
    }
  },
);

const rowsIn = (el: Element) => [...el.querySelectorAll<HTMLElement>('[data-message-id]')];
const heightOf = (row: HTMLElement) => heights[row.dataset.messageId!] ?? 0;
const total = (el: Element) => rowsIn(el).reduce((sum, row) => sum + heightOf(row), 0);
const pane = () => screen.getByRole('region');

function layOut() {
  const tops = new WeakMap<Element, number>();
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => view);
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return Math.max(view, total(this));
  });
  Object.defineProperty(HTMLElement.prototype, 'scrollTop', {
    configurable: true,
    get(this: HTMLElement) {
      return tops.get(this) ?? 0;
    },
    set(this: HTMLElement, to: number) {
      tops.set(this, Math.min(Math.max(0, to), this.scrollHeight - view));
    },
  });
  HTMLElement.prototype.scrollTo = function (this: HTMLElement, to?: ScrollToOptions | number) {
    this.scrollTop = (to as ScrollToOptions).top!;
  } as typeof HTMLElement.prototype.scrollTo;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const scroller = this.closest('[role=region]');
    if (!scroller || this === scroller) return new DOMRect(0, 0, 100, view);
    let top = -scroller.scrollTop;
    for (const row of rowsIn(scroller)) {
      if (row === this) break;
      top += heightOf(row);
    }
    return new DOMRect(0, top, 100, heightOf(this));
  });
}

const rows = (isRead = true) => (
  <MessageScroller label="Rows" isGrowing={false} onJump={() => {}}>
    {isRead && Object.keys(heights).map((id) => <MessageScrollerItem key={id} messageId={id} />)}
  </MessageScroller>
);
/** What a layout and the frame after it bring. */
const settle = () =>
  act(async () => {
    report();
    await new Promise((resolve) => setTimeout(resolve, 60));
  });
const fromEnd = () => total(pane()) - pane().scrollTop - view;

beforeEach(() => {
  view = 100;
  heights = { a: 300, b: 300 };
  layOut();
});

async function open() {
  const { rerender } = render(rows());
  await settle();
  return { draw: () => rerender(rows()) };
}

it('opens at its end, and follows text that grew again before the browser told of the scroll', async () => {
  await open();
  expect(fromEnd()).toBe(0);
  heights.b = 500;
  await settle();
  heights.b = 800;
  fireEvent.scroll(pane());
  await settle();
  expect(fromEnd()).toBe(0);
});

it('fades in as one with its first rows, not before them and not again with more', async () => {
  // Nothing animates here: the class is all there is of a fade, which starts anew only where it comes anew.
  const fades = () => pane().classList.contains('animate-fade-in');
  const { rerender } = render(rows(false));
  await settle();
  expect(fades()).toBe(false);
  rerender(rows());
  expect(fades()).toBe(true);
  await settle();
  expect(fromEnd()).toBe(0);
  const opened = pane();
  heights = { earlier: 400, ...heights, c: 50 };
  rerender(rows());
  expect(pane()).toBe(opened);
  expect(fades()).toBe(true);
});

it('stays where the person scrolled up to, and follows again from the end', async () => {
  await open();
  fireEvent.wheel(pane(), { deltaY: -50 });
  pane().scrollTop = 300;
  fireEvent.scroll(pane());
  heights.b = 600;
  await settle();
  expect(pane().scrollTop).toBe(300);

  fireEvent.click(screen.getByRole('button', { name: 'Jump to the end' }));
  heights.b = 700;
  await settle();
  expect(fromEnd()).toBe(0);
});

it.each([
  ['a wheel turned down', () => fireEvent.wheel(pane(), { deltaY: 30 })],
  ['Space', () => fireEvent.keyDown(pane(), { key: ' ' })],
])('keeps hold of the end through %s there', async (_what, press) => {
  await open();
  press();
  heights.b = 500;
  await settle();
  expect(fromEnd()).toBe(0);
});

it('keeps hold of the end through a scroll there that lands a fraction of a pixel short', async () => {
  await open();
  fireEvent.scroll(pane());
  pane().scrollTop -= 0.45;
  fireEvent.scroll(pane());
  heights.b = 500;
  await settle();
  expect(fromEnd()).toBe(0);
});

it('stays at its end when what stands under it takes from its height', async () => {
  await open();
  view = 40;
  await settle();
  expect(fromEnd()).toBe(0);
});

it('keeps hold of the end when a row comes in as the pane gets taller', async () => {
  view = 40;
  await open();
  // Past the time the library puts a scroll down to itself.
  await act(() => new Promise((resolve) => setTimeout(resolve, 250)));
  /** The browser moves the scroll up as the pane grows, and tells of it a frame later. */
  const grow = (to: number) => {
    view = to;
    pane().scrollTop = total(pane()) - view;
    report();
  };
  act(() => grow(100));
  heights.b = 350;
  fireEvent.scroll(pane());
  await settle();
  heights.b = 400;
  await settle();
  expect(fromEnd()).toBe(0);
});

it('leaves the lines being read in place when more comes above', async () => {
  const { draw } = await open();
  fireEvent.wheel(pane(), { deltaY: -50 });
  pane().scrollTop = 20;
  fireEvent.scroll(pane());
  await settle();
  heights = { earlier: 400, ...heights };
  draw();
  await settle();
  expect(pane().scrollTop).toBe(420);
});

it('is held by nothing once it is left, or all of it would stay in memory', async () => {
  const watched = () => [...observers].reduce((sum, { targets }) => sum + targets.size, 0);
  const { unmount } = render(rows());
  await settle();
  expect(watched()).toBeGreaterThan(0);
  expect(hinted.size).toBe(1);
  unmount();
  expect(watched()).toBe(0);
  expect(hinted.size).toBe(0);
});
