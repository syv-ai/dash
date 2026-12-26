// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useFollowEnd } from '../useFollowEnd';

const VIEW = 100;
let height = 0;
let report: () => void = () => {};

// One observer for the file: `observeSize` keeps the first it makes.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observed = new Set<Element>();
    constructor(callback: (entries: object[]) => void) {
      report = () =>
        callback(
          [...this.observed].map((target) => ({ target, contentRect: { width: 100, height } })),
        );
    }
    observe(el: Element) {
      this.observed.add(el);
    }
    unobserve(el: Element) {
      this.observed.delete(el);
    }
  },
);

beforeEach(() => {
  height = 1000;
});
afterEach(cleanup);

function Pane() {
  const { scroller, content, onScroll } = useFollowEnd(0);
  return (
    <div
      data-testid="pane"
      ref={(el) => {
        if (el) measure(el);
        return scroller(el);
      }}
      onScroll={onScroll}
    >
      <div ref={content} />
    </div>
  );
}

/** Scrolls as a browser does: never past the end. */
function measure(el: HTMLElement) {
  let top = 0;
  Object.defineProperties(el, {
    clientHeight: { configurable: true, value: VIEW },
    scrollHeight: { configurable: true, get: () => height },
    scrollTop: {
      configurable: true,
      get: () => top,
      set: (to: number) => (top = Math.min(to, height - VIEW)),
    },
  });
}

const grow = (by: number) => {
  height += by;
  act(report);
};

it('follows text that grew again before the browser told of the scroll', () => {
  const pane = render(<Pane />).getByTestId('pane');
  grow(200);
  height += 300;
  fireEvent.scroll(pane);
  act(report);
  expect(pane.scrollTop).toBe(height - VIEW);
});

it('stays where the person scrolled up to, and follows again from the end', () => {
  const pane = render(<Pane />).getByTestId('pane');
  grow(200);
  pane.scrollTop = 900;
  fireEvent.scroll(pane);
  grow(300);
  expect(pane.scrollTop).toBe(900);

  pane.scrollTop = height;
  fireEvent.scroll(pane);
  grow(300);
  expect(pane.scrollTop).toBe(height - VIEW);
});
