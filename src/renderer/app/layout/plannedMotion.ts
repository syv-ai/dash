import { EXPAND_EASE_MS, panelEaseMs } from '@renderer/ui/primitives';
import { whenFramesSettle } from '@renderer/lib';
import type { SidebarMotion } from '@renderer/features/inspector';

/** The most a planned motion's ease waits for its held layout's long frames. */
const SETTLE_CAP_MS = 250;

/** One planned move of the shell's columns (the task sidebar narrow ⇄
 *  expanded or hide ⇄ show, the left sidebar's own toggle). */
export interface MotionPlan {
  /** Calls `go` once the held layout's content is ready (an editor opening
   *  for the first time has mounted); returns a cancel. Default: at once. */
  ready?: (go: () => void) => () => void;
  /** Runs once, however the motion ends: eased, superseded or finished. */
  done?: () => void;
}

export interface PlannedMotion {
  /** Runs `plan`, ending the one running. */
  run(plan: MotionPlan): void;
  /** Ends the running motion at once. Nothing running: nothing to do. */
  finish(): void;
  /** Drops the running motion, its `done` with it (teardown). */
  stop(): void;
}

/**
 * The phases of the shell's planned motion, one for every way its sidebars
 * move, so they can't drift: the content takes its held layout first (`held`:
 * it paints, clipped by its column), then, once frames settle, every column
 * eases (`easing`), and the content lets go after (null). It moves nothing
 * and owes nothing: what the columns ease to is the shell's state as it is.
 */
export function createPlannedMotion(
  onPhase: (phase: SidebarMotion['phase'] | null) => void,
): PlannedMotion {
  let running: { cancel: () => void; done?: () => void } | null = null;
  /** Takes the running motion out of the way; returns what it still has to do. */
  const end = () => {
    const ending = running;
    running = null;
    ending?.cancel();
    return ending?.done;
  };

  return {
    run(plan) {
      end()?.();
      let timer: ReturnType<typeof setTimeout> | undefined;
      let cancelSettle = () => {};
      let cancelReady = () => {};
      const mine = {
        cancel: () => {
          cancelReady();
          cancelSettle();
          clearTimeout(timer);
        },
        done: plan.done,
      };
      running = mine;
      onPhase('held');
      const ease = () => {
        onPhase('easing');
        timer = setTimeout(() => {
          running = null;
          onPhase(null);
          plan.done?.();
        }, panelEaseMs(EXPAND_EASE_MS));
      };
      // The ease starts once the held layout has painted and its long frames
      // are over, from a task of its own: a transition's
      // clock starts at the frame its style change lands in.
      const settleThenEase = () => {
        cancelSettle = whenFramesSettle(ease, SETTLE_CAP_MS);
      };
      if (plan.ready) cancelReady = plan.ready(settleThenEase);
      else settleThenEase();
    },
    finish() {
      if (!running) return;
      const done = end();
      onPhase(null);
      done?.();
    },
    stop() {
      if (!running) return;
      end();
      onPhase(null);
    },
  };
}
