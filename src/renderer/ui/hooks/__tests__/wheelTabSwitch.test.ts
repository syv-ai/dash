import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  listenWheelTabs,
  WHEEL_GAP_MS,
  WHEEL_IDLE,
  WHEEL_STEP_PX,
  stepTab,
  wheelTabStep,
  type WheelInput,
  type WheelState,
} from '../useWheelTabSwitch';

/** Feeds events in order; the steps they make. */
function run(events: WheelInput[], from: WheelState = WHEEL_IDLE) {
  let state = from;
  const steps: number[] = [];
  const taken: boolean[] = [];
  for (const e of events) {
    const next = wheelTabStep(state, e);
    state = next.state;
    taken.push(next.take);
    if (next.step !== 0) steps.push(next.step);
  }
  return { steps, state, taken };
}

/** A trackpad stream: `n` events `dx` apart by 16ms from `t0`. */
const stream = (n: number, dx: number, t0 = 0, dy = 0, nested?: () => boolean): WheelInput[] =>
  Array.from({ length: n }, (_, i) => ({ dx, dy, t: t0 + i * 16, nested }));

const after = (events: WheelInput[], gap = 16) => events.at(-1)!.t + gap;

/*
 * A modelled macOS trackpad swipe (no trackpad on the test machine): the
 * fingers' phase ramps up and eases off over ~8 events, then AppKit's
 * momentum tail decays (x0.95 per 16ms frame) for about a second, with no
 * gap anywhere near WHEEL_GAP_MS.
 */
const FINGERS = [2, 5, 9, 14, 18, 20, 18, 15];
function swipe(t0: number): WheelInput[] {
  const out: WheelInput[] = FINGERS.map((d, i) => ({ dx: d, dy: 0, t: t0 + i * 12 }));
  const lift = out.at(-1)!.t;
  for (let d = FINGERS.at(-1)! * 0.95, t = lift + 16; t - lift < 1200; d *= 0.95, t += 16) {
    out.push({ dx: Math.round(d * 10) / 10, dy: 0, t });
  }
  return out;
}

/** An element as the listener reads it: its parent, whether it is a wheel
 *  surface, its capture listeners. Nothing in it overflows. */
class FakeElement {
  attrs = new Set<string>();
  listeners: ((e: unknown) => void)[] = [];
  scrollWidth = 100;
  clientWidth = 100;
  constructor(readonly parentElement: FakeElement | null = null) {}
  setAttribute(name: string) {
    this.attrs.add(name);
  }
  removeAttribute(name: string) {
    this.attrs.delete(name);
  }
  closest(selector: string): FakeElement | null {
    const name = selector.slice(1, -1);
    if (this.attrs.has(name)) return this;
    return this.parentElement?.closest(selector) ?? null;
  }
  addEventListener(_type: string, fn: (e: unknown) => void) {
    this.listeners.push(fn);
  }
  removeEventListener(_type: string, fn: (e: unknown) => void) {
    this.listeners = this.listeners.filter((l) => l !== fn);
  }
}

/** A wheel event at `target`, through the capture phase from the outermost
 *  ancestor in, until one stops it. */
function wheel(target: FakeElement, deltaX: number, timeStamp: number) {
  const path: FakeElement[] = [];
  for (let n: FakeElement | null = target; n; n = n.parentElement) path.unshift(n);
  let stopped = false;
  const e = {
    target,
    deltaX,
    deltaY: 0,
    deltaMode: 0,
    timeStamp,
    preventDefault: () => {},
    stopPropagation: () => void (stopped = true),
  };
  for (const n of path) {
    for (const l of n.listeners) l(e);
    if (stopped) return;
  }
}

describe('the simple wheel form', () => {
  beforeEach(() => vi.stubGlobal('Element', FakeElement));
  afterEach(() => vi.unstubAllGlobals());

  it('a sideways swipe past 40px steps one tab', () => {
    expect(run(stream(3, (WHEEL_STEP_PX - 1) / 3)).steps).toEqual([]);
    expect(run(stream(4, WHEEL_STEP_PX / 4)).steps).toEqual([1]);
    expect(run(stream(2, -WHEEL_STEP_PX)).steps).toEqual([-1]);
  });

  it('one swipe steps once however long its tail', () => {
    expect(run(stream(60, 30)).steps).toEqual([1]);
    expect(run(swipe(0)).steps).toEqual([1]);
  });

  it('after a 160ms gap the next swipe steps again', () => {
    const first = swipe(0);
    const second = swipe(after(first, WHEEL_GAP_MS + 1));
    expect(run([...first, ...second]).steps).toEqual([1, 1]);
  });

  it("a second swipe started inside the first one's tail does not step", () => {
    const first = swipe(0);
    // Begun while the first one's momentum still runs, the two streams interleave.
    const second = swipe(first[30]!.t + 8);
    const both = [...first, ...second].sort((a, b) => a.t - b.t);
    expect(run(both).steps).toEqual([1]);
  });

  it('a vertical scroll never steps', () => {
    expect(run(stream(20, 30, 0, 31)).steps).toEqual([]);
    // Started vertical, it stays a scroll however it drifts, and is never taken.
    const down = stream(3, 0, 0, 20);
    const { steps, taken } = run([...down, ...stream(20, 30, after(down))]);
    expect(steps).toEqual([]);
    expect(taken.every((t) => !t)).toBe(true);
  });

  it('a swipe a nested scroller starts owning never steps, even once it runs out of room', () => {
    let room = 3;
    // The child runs out of room mid-gesture: the momentum doesn't switch.
    const nested = () => room-- > 0;
    const { steps, taken } = run(stream(30, 30, 0, 0, nested));
    expect(steps).toEqual([]);
    expect(taken.every((t) => !t)).toBe(true);
  });

  it('the inner tab row takes the swipe, not the outer', () => {
    const outer = new FakeElement();
    const inner = new FakeElement(new FakeElement(outer));
    const target = new FakeElement(inner);
    const outerSteps: number[] = [];
    const innerSteps: number[] = [];
    const none = { current: undefined };
    const offOuter = listenWheelTabs(
      outer as unknown as HTMLElement,
      { current: (s) => outerSteps.push(s) },
      none,
    );
    const offInner = listenWheelTabs(
      inner as unknown as HTMLElement,
      { current: (s) => innerSteps.push(s) },
      none,
    );
    for (const [i, dx] of [20, 20, 20].entries()) wheel(target, dx, i * 16);
    expect(innerSteps).toEqual([1]);
    expect(outerSteps).toEqual([]);
    // Over the outer surface but outside the inner one, the outer takes it.
    for (const [i, dx] of [20, 20, 20].entries()) wheel(outer, dx, 1000 + i * 16);
    expect(outerSteps).toEqual([1]);
    offOuter();
    offInner();
  });
});

describe('wheelTabStep', () => {
  it('starts the travel over when the direction turns', () => {
    expect(run([...stream(1, 30), ...stream(1, -30, 16), ...stream(1, 30, 32)]).steps).toEqual([]);
  });

  it('waits for a moving event to settle the owner', () => {
    expect(run([{ dx: 0, dy: 0, t: 0 }, ...stream(4, 20, 16)]).steps).toEqual([1]);
  });

  it('asks the nested scroller only at the start of a gesture', () => {
    let asked = 0;
    const nested = () => (asked++, false);
    run(stream(30, 30, 0, 0, nested));
    expect(asked).toBe(1);
  });

  it('switches on a fresh gesture once the nested scroller is at its edge', () => {
    const first = stream(10, 30, 0, 0, () => true);
    const second = stream(10, 30, after(first, WHEEL_GAP_MS + 1), 0, () => false);
    expect(run([...first, ...second]).steps).toEqual([1]);
  });

  it('takes every event of a gesture the tabs own, vertical drift included', () => {
    const { taken } = run([...stream(4, 30), ...stream(2, 1, 64, 10)]);
    expect(taken.every(Boolean)).toBe(true);
  });

  it('drops travel left over from an earlier gesture', () => {
    const { state } = run(stream(1, WHEEL_STEP_PX - 1));
    expect(run([{ dx: 2, dy: 0, t: WHEEL_GAP_MS + 1 }], state).steps).toEqual([]);
  });
});

describe('stepTab', () => {
  const order = ['a', 'b', 'c'];
  it('picks the neighbour', () => {
    expect(stepTab(order, 'b', 1)).toBe('c');
    expect(stepTab(order, 'b', -1)).toBe('a');
  });
  it("doesn't wrap, and knows no stranger", () => {
    expect(stepTab(order, 'c', 1)).toBeUndefined();
    expect(stepTab(order, 'a', -1)).toBeUndefined();
    expect(stepTab(order, 'z', 1)).toBeUndefined();
  });
});
