import { describe, expect, it } from 'vitest';
import { createFlash, type FlashTimers } from '../useFlash';

/** Timers that fire only when `advance` passes their deadline. */
function fakeTimers() {
  let now = 0;
  let next = 0;
  const pending = new Map<number, { at: number; fn: () => void }>();
  const timers: FlashTimers = {
    set: (fn, ms) => {
      pending.set(++next, { at: now + ms, fn });
      return next;
    },
    clear: (handle) => {
      pending.delete(handle as number);
    },
  };
  const advance = (ms: number) => {
    now += ms;
    for (const [id, t] of [...pending]) {
      if (t.at <= now) {
        pending.delete(id);
        t.fn();
      }
    }
  };
  return { timers, advance, pending };
}

describe('createFlash', () => {
  it('flash turns on then off after ms', () => {
    const { timers, advance } = fakeTimers();
    const seen: boolean[] = [];
    const f = createFlash(100, (on) => seen.push(on), timers);
    f.flash();
    expect(seen).toEqual([true]);
    advance(99);
    expect(seen).toEqual([true]);
    advance(1);
    expect(seen).toEqual([true, false]);
  });

  it('a second flash restarts the timer', () => {
    const { timers, advance } = fakeTimers();
    const seen: boolean[] = [];
    const f = createFlash(100, (on) => seen.push(on), timers);
    f.flash();
    advance(60);
    f.flash();
    advance(60);
    expect(seen).toEqual([true]);
    advance(40);
    expect(seen).toEqual([true, false]);
  });

  it('dispose clears a pending timer', () => {
    const { timers, advance, pending } = fakeTimers();
    const seen: boolean[] = [];
    const f = createFlash(100, (on) => seen.push(on), timers);
    f.flash();
    f.dispose();
    expect(pending.size).toBe(0);
    advance(200);
    expect(seen).toEqual([true]);
  });
});
