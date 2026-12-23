import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPlannedMotion, type PlannedMotion } from '../plannedMotion';

/*
 * The planned motion's phases and its ends: eased out, superseded, finished
 * early, or dropped. `done` runs once whichever it is, but for a drop.
 */

let phases: (string | null)[];
let motion: PlannedMotion;
const done = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 16),
  );
  vi.stubGlobal('cancelAnimationFrame', (id: ReturnType<typeof setTimeout>) => clearTimeout(id));
  done.mockClear();
  phases = [];
  motion = createPlannedMotion((phase) => phases.push(phase));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const settle = () => vi.advanceTimersByTimeAsync(2000);
/** To where the frames have settled, and so into the ease. */
const untilEasing = () => vi.advanceTimersByTimeAsync(300);

it('holds, eases, lets go, then runs its end', async () => {
  done.mockImplementationOnce(() => expect(phases.at(-1)).toBeNull());
  motion.run({ done });
  expect(phases).toEqual(['held']);
  await untilEasing();
  expect(phases).toEqual(['held', 'easing']);
  expect(done).not.toHaveBeenCalled();
  await settle();
  expect(phases).toEqual(['held', 'easing', null]);
  expect(done).toHaveBeenCalledTimes(1);
});

it('holds until what it waits for is ready', async () => {
  let go = () => {};
  motion.run({
    ready: (ready) => {
      go = ready;
      return () => {};
    },
  });
  await settle();
  expect(phases).toEqual(['held']);
  go();
  await untilEasing();
  expect(phases).toEqual(['held', 'easing']);
});

it.each([
  ['held', 0],
  ['easing', 300],
])(
  'superseded while %s, it ends before the next one holds, and never eases after',
  async (_, ms) => {
    const cancelReady = vi.fn();
    motion.run({
      ready: (go) => {
        go();
        return cancelReady;
      },
      done: () => {
        done();
        phases.push('done');
      },
    });
    await vi.advanceTimersByTimeAsync(ms);
    phases = [];
    motion.run({});
    expect(phases).toEqual(['done', 'held']);
    expect(cancelReady).toHaveBeenCalled();
    await settle();
    expect(phases).toEqual(['done', 'held', 'easing', null]);
    expect(done).toHaveBeenCalledTimes(1);
  },
);

it.each([
  ['held', 0],
  ['easing', 300],
])('finished while %s, it lets go and runs its end at once, and only once', async (_, ms) => {
  motion.run({ done });
  await vi.advanceTimersByTimeAsync(ms);
  motion.finish();
  expect(phases.at(-1)).toBeNull();
  expect(done).toHaveBeenCalledTimes(1);
  const told = phases.length;
  motion.finish();
  await settle();
  expect(phases).toHaveLength(told);
  expect(done).toHaveBeenCalledTimes(1);
});

it('stopped, it lets go and its end never runs', async () => {
  motion.run({ done });
  await untilEasing();
  motion.stop();
  expect(phases.at(-1)).toBeNull();
  await settle();
  expect(done).not.toHaveBeenCalled();
});
