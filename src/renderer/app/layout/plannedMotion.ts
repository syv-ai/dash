import { EXPAND_EASE_MS, panelEaseMs } from '@renderer/ui/primitives';
import { heldAcrossRail, type Held, type PanelExtent, whenFramesSettle } from '@renderer/lib';
import type { SidebarMotion } from '@renderer/features/inspector';

/** The most a planned motion's ease waits for its held layout's long frames. */
const SETTLE_CAP_MS = 250;

export type Hold = Omit<SidebarMotion, 'phase'>;

/** Where a planned motion is: its phase, the task sidebar's hold if the plan
 *  has one, and the left sidebar's while it eases. */
export interface MotionState {
  phase: SidebarMotion['phase'];
  hold?: Hold;
  left?: Held;
}

/** One planned move of the shell's panels (the task sidebar narrow ⇄
 *  expanded or hide ⇄ show, the left sidebar's own toggle). */
export interface MotionPlan {
  /** What the task sidebar's content holds through it (see `SidebarMotion`);
   *  none when the move leaves it to the panels (the left sidebar's toggle). */
  hold?: Hold;
  /** Calls `go` once the held layout's content is ready (an editor opening
   *  for the first time has mounted); returns a cancel. Default: at once. */
  ready?: (go: () => void) => () => void;
  /** Moves the panels. Returns the held width (px) when it is only known
   *  once the panel has its end layout (showing: the library clamps it). */
  move: () => number | void;
  movesLeft?: boolean;
  done?: () => void;
}

export interface PlannedMotion {
  /** Runs `plan`, superseding the one running; returns its cancel. A plan
   *  superseded before its move lands it at once, without the ease, so a
   *  quick second toggle never loses the first. Its own cancel drops it,
   *  and says whether that dropped a move still owed. */
  run(plan: MotionPlan): () => boolean;
  /** Moves the panels at once, at no ease (a task switch): supersedes
   *  the running plan without landing the move it owes, which was for the
   *  layout being left. */
  land(plan: Pick<MotionPlan, 'move' | 'done'>): void;
  /** Ends any motion at once, its content let go (nothing to move with). */
  stop(): void;
  /** Ends the running motion at once, its layout kept: a move it still owes
   *  lands, unheld and without the ease, and its `done` runs (a task switch
   *  that keeps the shell's state, or the task left), every `animate` flag
   *  cleared. Nothing running: nothing to do. */
  finish(): void;
  /** The ease in force, for clearing panels' `animate` flags: the slower
   *  one while a motion runs, so no panel's flag clears mid-ease. */
  easeNow(): number;
}

/**
 * The shell's planned motion, one for every way its sidebars move, so they
 * can't drift: the content takes its held layout first (`held`: it paints,
 * clipped by the panel), then, once frames settle, every panel eases
 * (`easing`), and the content lets go after. A new motion
 * supersedes the one running: one not yet moved moves at once, unheld. A
 * task switch lands instead (`land`): no hold, no ease.
 */
export function createPlannedMotion({
  onState,
  measureLeft,
  animate,
}: {
  onState: (state: MotionState | null) => void;
  measureLeft: () => PanelExtent | null;
  animate: (panels: { taskSidebar?: boolean; sidebar?: boolean }) => void;
}): PlannedMotion {
  let running = false;
  // The running plan set the panels' `animate` flags and its ease hasn't
  // cleared them: ended early, they must clear here, or the next snap eases.
  let flagged = false;
  // Ends the running plan. `supersede`: a new one supersedes it, so a move it
  // still owes lands at once, unheld and without the ease, with its `done`.
  // `finish`: the same, and its `done` runs even once it has moved. `drop`:
  // neither runs.
  let endRunning: (end: 'drop' | 'supersede' | 'finish') => void = () => {};

  // Ends the running plan, as `how` says, and lets its content go. Its owed
  // move and `done` run last, so a plan its `done` starts is left be.
  // `allFlags`: clear the `animate` flags whoever set them (another ease).
  const end = (how: 'drop' | 'finish' = 'drop', allFlags = false) => {
    const ending = endRunning;
    endRunning = () => {};
    running = false;
    if (flagged || allFlags) {
      flagged = false;
      animate({ taskSidebar: false, sidebar: false });
    }
    onState(null);
    ending(how);
  };

  return {
    easeNow: () => panelEaseMs(running ? EXPAND_EASE_MS : undefined),
    stop: () => end(),
    finish() {
      if (running) end('finish', true);
    },
    land(plan) {
      end('drop', true);
      plan.move();
      plan.done?.();
    },
    run(plan) {
      endRunning('supersede');
      running = true;
      onState({ phase: 'held', hold: plan.hold });
      let timer: ReturnType<typeof setTimeout> | undefined;
      let cancelSettle = () => {};
      // Its move hasn't run, and it hasn't been cancelled.
      let owed = true;
      const ease = () => {
        owed = false;
        flagged = true;
        animate(plan.movesLeft ? { taskSidebar: true, sidebar: true } : { taskSidebar: true });
        const leftBefore = plan.movesLeft ? measureLeft() : null;
        const width = plan.move();
        const leftAfter = leftBefore && measureLeft();
        const left = leftBefore && leftAfter ? heldAcrossRail(leftBefore, leftAfter) : undefined;
        const hold = plan.hold && { ...plan.hold, width: width ?? plan.hold.width };
        onState({ phase: 'easing', hold, left });
        timer = setTimeout(() => {
          running = false;
          flagged = false;
          endRunning = () => {};
          animate({ taskSidebar: false, sidebar: false });
          onState(null);
          plan.done?.();
        }, panelEaseMs(EXPAND_EASE_MS));
      };
      // The ease starts once the held layout has painted and its long frames
      // are over, from a task of its own: a transition's
      // clock starts at the frame its style change lands in.
      const settleThenEase = () => {
        cancelSettle = whenFramesSettle(ease, SETTLE_CAP_MS);
      };
      let cancelReady = () => {};
      if (plan.ready) cancelReady = plan.ready(settleThenEase);
      else settleThenEase();
      const cancel = () => {
        const dropped = owed;
        owed = false;
        cancelReady();
        cancelSettle();
        clearTimeout(timer);
        return dropped;
      };
      endRunning = (end) => {
        const wasOwed = owed;
        cancel();
        if (end === 'drop' || (end === 'supersede' && !wasOwed)) return;
        if (wasOwed) plan.move();
        plan.done?.();
      };
      return cancel;
    },
  };
}
