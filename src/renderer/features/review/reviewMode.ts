import { create } from 'zustand';
import type { PrRef } from '@shared/types';
import { ipc } from '@renderer/platform';

interface ReviewModes {
  /**
   * Per task: the PR it is in review mode for; null in normal mode, absent
   * until main has said (or the person picked one).
   */
  modes: Record<string, PrRef | null>;
  /** Enter review mode for `pr` (null exits it): shown at once, saved behind. */
  setMode: (taskId: string, pr: PrRef | null) => void;
  /** Before asking main for the task's mode: the token `settle` takes back. */
  ask: (taskId: string) => number;
  /**
   * Main's answer to an `ask`. Dropped when the person changed the mode since
   * (`setMode`): the answer was read before their change reached main.
   */
  settle: (taskId: string, mode: PrRef | null, asked: number) => void;
}

const sameRef = (a: PrRef | null | undefined, b: PrRef | null): boolean =>
  a === b || (!!a && !!b && a.provider === b.provider && a.number === b.number);

export const useReviewModes = create<ReviewModes>((set, get) => {
  /** Per task, bumped by each `setMode`. */
  const epochs = new Map<string, number>();
  const put = (taskId: string, mode: PrRef | null) => {
    const had = get().modes[taskId];
    if (had !== undefined && sameRef(had, mode)) return;
    set({ modes: { ...get().modes, [taskId]: mode } });
  };
  return {
    modes: {},
    setMode: (taskId, pr) => {
      epochs.set(taskId, (epochs.get(taskId) ?? 0) + 1);
      put(taskId, pr);
      void ipc()
        .prReviewSetMode({ taskId, pr })
        .catch(() => undefined);
    },
    ask: (taskId) => epochs.get(taskId) ?? 0,
    settle: (taskId, mode, asked) => {
      if ((epochs.get(taskId) ?? 0) === asked) put(taskId, mode);
    },
  };
});

/** The task's review-mode PR as far as Dash knows: undefined until main has said. */
export const modeOf = (taskId: string): PrRef | null | undefined =>
  useReviewModes.getState().modes[taskId];
