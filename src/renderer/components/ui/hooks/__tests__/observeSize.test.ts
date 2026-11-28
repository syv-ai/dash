import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ObserveSize from '../observeSize';

/** A ResizeObserver whose callbacks the test fires by hand. */
class FakeResizeObserver {
  static all: FakeResizeObserver[] = [];
  observed = new Map<Element, ResizeObserverOptions | undefined>();
  constructor(private readonly callback: ResizeObserverCallback) {
    FakeResizeObserver.all.push(this);
  }
  observe(el: Element, opts?: ResizeObserverOptions) {
    this.observed.set(el, opts);
  }
  unobserve(el: Element) {
    this.observed.delete(el);
  }
  disconnect() {
    this.observed.clear();
  }
  /** Reports `el` at a size: the same for both boxes, as with no padding. */
  resize(el: Element, width: number, height: number) {
    const box = [{ inlineSize: width, blockSize: height }];
    const entry = {
      target: el,
      contentRect: { width, height },
      contentBoxSize: box,
      borderBoxSize: box,
    } as unknown as ResizeObserverEntry;
    this.callback([entry], this as unknown as ResizeObserver);
  }
}

/** An element with a bounding box and nothing else. */
function fakeElement(width = 100, height = 20): Element {
  return { getBoundingClientRect: () => ({ width, height }) } as unknown as Element;
}

let observeSize: typeof ObserveSize.observeSize;

beforeEach(async () => {
  FakeResizeObserver.all = [];
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  vi.resetModules();
  ({ observeSize } = await import('../observeSize'));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const ro = () => FakeResizeObserver.all[0]!;

describe('observeSize', () => {
  it('one observer serves many elements', () => {
    const a = fakeElement();
    const b = fakeElement();
    observeSize(a, () => {});
    observeSize(b, () => {});
    expect(FakeResizeObserver.all).toHaveLength(1);
    expect([...ro().observed.keys()]).toEqual([a, b]);
  });

  it('immediate calls back synchronously with the current size', () => {
    const seen: ObserveSize.Size[] = [];
    observeSize(fakeElement(120.4, 30.6), (s) => seen.push(s));
    expect(seen).toEqual([{ width: 120, height: 31 }]);
  });

  it('a sub-pixel change does not notify', () => {
    const el = fakeElement(100, 20);
    const seen: ObserveSize.Size[] = [];
    observeSize(el, (s) => seen.push(s));
    ro().resize(el, 100.3, 19.8);
    expect(seen).toHaveLength(1);
    ro().resize(el, 101, 20);
    expect(seen).toEqual([
      { width: 100, height: 20 },
      { width: 101, height: 20 },
    ]);
  });

  it('the last unobserve of an element unobserves it', () => {
    const el = fakeElement();
    const offA = observeSize(el, () => {});
    const offB = observeSize(el, () => {});
    offA();
    expect(ro().observed.has(el)).toBe(true);
    offB();
    expect(ro().observed.has(el)).toBe(false);
  });

  it('two callbacks on one element both fire and leave independently', () => {
    const el = fakeElement(100, 20);
    const a: number[] = [];
    const b: number[] = [];
    const offA = observeSize(el, (s) => a.push(s.width), { immediate: false });
    observeSize(el, (s) => b.push(s.width), { immediate: false });
    ro().resize(el, 110, 20);
    offA();
    ro().resize(el, 120, 20);
    expect(a).toEqual([110]);
    expect(b).toEqual([110, 120]);
  });

  it('box: border reads borderBoxSize', () => {
    const el = fakeElement();
    const seen: ObserveSize.Size[] = [];
    observeSize(el, (s) => seen.push(s), { box: 'border', immediate: false });
    const border = FakeResizeObserver.all.find((o) => o.observed.has(el))!;
    expect(border.observed.get(el)).toEqual({ box: 'border-box' });
    const entry = {
      target: el,
      contentRect: { width: 80, height: 10 },
      contentBoxSize: [{ inlineSize: 80, blockSize: 10 }],
      borderBoxSize: [{ inlineSize: 90, blockSize: 14 }],
    } as unknown as ResizeObserverEntry;
    (border as unknown as { callback: ResizeObserverCallback }).callback(
      [entry],
      border as unknown as ResizeObserver,
    );
    expect(seen).toEqual([{ width: 90, height: 14 }]);
  });
});
