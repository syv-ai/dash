import {
  EXPAND_EASE_MS,
  panelEaseMs,
  heldAcrossRail,
  type Held,
  type PanelExtent,
} from '@renderer/ui';
import type { SidebarMotion } from '@renderer/features/inspector/views';
import { whenFramesSettle } from '@renderer/lib';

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
  /** The left sidebar moves with it. */
  movesLeft?: boolean;
  /** After the ease. */
  done?: () => void;
}

export interface PlannedMotion {
  /** Runs `plan`, cancelling the one running; returns its cancel. */
  run(plan: MotionPlan): () => void;
  /** Ends any motion at once, its content let go (nothing to move with). */
  stop(): void;
  /** The ease in force, for clearing panels' `animate` flags: the slower
   *  one while a motion runs, so no panel's flag clears mid-ease. */
  easeNow(): number;
}

/**
 * The shell's planned motion (D258, D262, D264, D266), one for every way its
 * sidebars move (narrow ⇄ expanded, closing the editor, hide ⇄ show, ⌘B),
 * so they can't drift: the content takes its held layout first (`held`: it
 * paints, clipped by the panel), then, once frames settle, every panel eases
 * over EXPAND_EASE_MS with `ease-calm` (`easing`), and the content lets go
 * after. A new motion cancels the one running. `onState` hears each phase
 * (null once over); the left sidebar's hold is measured by `measureLeft`
 * around the move of any plan that `movesLeft`; `animate` sets the panels'
 * `animate` flags.
 */
export function createPlannedMotion({
  onState,
  measureLeft,
  animate,
}: {
  onState: (state: MotionState | null) => void;
  measureLeft: () => PanelExtent | null;
  animate: (panels: { changes?: boolean; sidebar?: boolean }) => void;
}): PlannedMotion {
  let running = false;
  let cancelRunning = () => {};

  return {
    easeNow: () => panelEaseMs(running ? EXPAND_EASE_MS : undefined),
    stop() {
      cancelRunning();
      cancelRunning = () => {};
      running = false;
      onState(null);
    },
    run(plan) {
      cancelRunning();
      running = true;
      onState({ phase: 'held', hold: plan.hold });
      let timer: ReturnType<typeof setTimeout> | undefined;
      let cancelSettle = () => {};
      const ease = () => {
        animate(plan.movesLeft ? { changes: true, sidebar: true } : { changes: true });
        const leftBefore = plan.movesLeft ? measureLeft() : null;
        const width = plan.move();
        const leftAfter = leftBefore && measureLeft();
        const left = leftBefore && leftAfter ? heldAcrossRail(leftBefore, leftAfter) : undefined;
        const hold = plan.hold && { ...plan.hold, width: width ?? plan.hold.width };
        onState({ phase: 'easing', hold, left });
        timer = setTimeout(() => {
          running = false;
          cancelRunning = () => {};
          animate({ changes: false, sidebar: false });
          onState(null);
          plan.done?.();
        }, panelEaseMs(EXPAND_EASE_MS));
      };
      // The ease starts once the held layout has painted and its long frames
      // are over, from a task of its own (D112): a transition's clock starts
      // at the frame its style change lands in.
      const settleThenEase = () => {
        cancelSettle = whenFramesSettle(ease, SETTLE_CAP_MS);
      };
      let cancelReady = () => {};
      if (plan.ready) cancelReady = plan.ready(settleThenEase);
      else settleThenEase();
      const cancel = () => {
        cancelReady();
        cancelSettle();
        clearTimeout(timer);
      };
      cancelRunning = cancel;
      return cancel;
    },
  };
}
