import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPlannedMotion, type MotionState } from '../plannedMotion';

/*
 * The shell's planned motion on its own: what a plan ending early leaves the
 * panels' `animate` flags at, and a task switch landing at once.
 */

type Flags = { taskSidebar: boolean; sidebar: boolean };

let flags: Flags;
let states: (MotionState | null)[];
let motion: ReturnType<typeof createPlannedMotion>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 16),
  );
  vi.stubGlobal('cancelAnimationFrame', (id: ReturnType<typeof setTimeout>) => clearTimeout(id));
  flags = { taskSidebar: false, sidebar: false };
  states = [];
  motion = createPlannedMotion({
    onState: (s) => states.push(s),
    measureLeft: () => null,
    animate: (panels) => void Object.assign(flags, panels),
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A plan whose ease has started: flags set, its timer still to run. */
async function easing() {
  const plan = {
    hold: { width: 400, to: 'expanded' as const },
    movesLeft: true,
    move: vi.fn(),
    done: vi.fn(),
  };
  motion.run(plan);
  await vi.advanceTimersByTimeAsync(300);
  expect(states.at(-1)?.phase).toBe('easing');
  return plan;
}

describe('stop', () => {
  it('mid-ease clears the flags the plan set', async () => {
    await easing();
    expect(flags).toEqual({ taskSidebar: true, sidebar: true });
    motion.stop();
    expect(flags).toEqual({ taskSidebar: false, sidebar: false });
    expect(states.at(-1)).toBeNull();
  });

  it("leaves a flag no plan set (another ease's) as it is", () => {
    flags.taskSidebar = true;
    motion.stop();
    expect(flags.taskSidebar).toBe(true);
  });
});

describe('land', () => {
  it('moves and ends at once, its flags cleared and no state held', () => {
    flags = { taskSidebar: true, sidebar: true };
    const plan = { move: vi.fn(), done: vi.fn() };
    motion.land(plan);
    expect(plan.move).toHaveBeenCalledTimes(1);
    expect(plan.done).toHaveBeenCalledTimes(1);
    expect(flags).toEqual({ taskSidebar: false, sidebar: false });
    expect(states.at(-1)).toBeNull();
  });

  it('supersedes a plan still held without landing the move it owes', async () => {
    const held = { hold: { width: 400, to: 'expanded' as const }, move: vi.fn(), done: vi.fn() };
    motion.run(held);
    motion.land({ move: vi.fn() });
    await vi.advanceTimersByTimeAsync(2000);
    expect(held.move).not.toHaveBeenCalled();
    expect(held.done).not.toHaveBeenCalled();
  });

  it('supersedes a plan mid-ease: its end never runs, the flags stay clear', async () => {
    const plan = await easing();
    motion.land({ move: vi.fn() });
    await vi.advanceTimersByTimeAsync(2000);
    expect(plan.move).toHaveBeenCalledTimes(1);
    expect(plan.done).not.toHaveBeenCalled();
    expect(flags).toEqual({ taskSidebar: false, sidebar: false });
    expect(states.at(-1)).toBeNull();
  });
});

describe('finish', () => {
  it("lands a held plan's owed move and runs its end, at once", async () => {
    const held = { hold: { width: 400, to: 'narrow' as const }, move: vi.fn(), done: vi.fn() };
    motion.run(held);
    motion.finish();
    expect(held.move).toHaveBeenCalledTimes(1);
    expect(held.done).toHaveBeenCalledTimes(1);
    expect(states.at(-1)).toBeNull();
    await vi.advanceTimersByTimeAsync(2000);
    expect(held.move).toHaveBeenCalledTimes(1);
    expect(held.done).toHaveBeenCalledTimes(1);
  });

  it('mid-ease runs the end only, and clears the flags', async () => {
    const plan = await easing();
    motion.finish();
    expect(plan.move).toHaveBeenCalledTimes(1);
    expect(plan.done).toHaveBeenCalledTimes(1);
    expect(flags).toEqual({ taskSidebar: false, sidebar: false });
    expect(states.at(-1)).toBeNull();
  });

  it('while frames settle lands the owed move once, its ease never starting', async () => {
    const plan = { hold: { width: 400, to: 'narrow' as const }, move: vi.fn(), done: vi.fn() };
    motion.run(plan);
    await vi.advanceTimersByTimeAsync(20);
    expect(states.at(-1)?.phase).toBe('held');
    motion.finish();
    await vi.advanceTimersByTimeAsync(2000);
    expect(plan.move).toHaveBeenCalledTimes(1);
    expect(plan.done).toHaveBeenCalledTimes(1);
    expect(flags).toEqual({ taskSidebar: false, sidebar: false });
    expect(states.at(-1)).toBeNull();
  });

  it("clears a flag another ease set, so the landed move doesn't ease", async () => {
    motion.run({ move: vi.fn() });
    flags.taskSidebar = true;
    motion.finish();
    expect(flags.taskSidebar).toBe(false);
  });

  it('does nothing with no motion running', () => {
    motion.finish();
    expect(states).toEqual([]);
  });
});
