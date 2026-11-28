/**
 * Review mode, per task, as a state machine (D73). `reduceReviewMode` is the
 * whole rule set: what each event does to a task's mode, and what follows
 * from it (a save, the editor's view, the sidebar's view, a toast). The store
 * runs it: it keeps each task's state, sends the saves to main, and hands the
 * rest to the task's surface (its sidebar and editor, while they show).
 *
 * Three things the machine guarantees that the effects it replaced did not:
 * - a PR's view asked for by a mode the task has since left is never shown,
 *   and its failed load is never reported (`ReviewSurface.showPr`'s signal);
 * - entering a PR with a landing view lands there, also from another PR;
 * - a save main refused puts the mode back to what main holds, at once, with
 *   a toast that offers the change again: it does not end by itself at the
 *   next listing.
 *
 * Events are taken one at a time: one raised while another's effects run
 * (a save that fails inside the call) waits for those to finish.
 */
import { create } from 'zustand';
import type { PrRef } from '@shared/types';
import { createGeneration, ipc, toast, unwrap } from '@renderer/platform';
import type { Generation, Unsubscribe } from '@renderer/platform';
import type { ReviewLanding } from './landing';

/** A task's review mode: null in normal mode, undefined until main has said (or the person picked). */
type Mode = PrRef | null | undefined;

interface ReviewModeState {
  /** The PR the task is in review mode for. */
  mode: Mode;
  /** The mode main last confirmed holding; undefined until it has. */
  saved: Mode;
  /** How many times the person changed the mode: stamps what was asked or saved before a change. */
  changes: number;
}

type ReviewModeEvent =
  /** The person enters review mode for `pr`, on `landOn` (Overview if none). */
  | { type: 'enter'; pr: PrRef; landOn?: ReviewLanding }
  /** The person leaves review mode. */
  | { type: 'exit' }
  /** Main's answer to a question asked at `asked` changes: the mode it holds. */
  | { type: 'loaded'; mode: PrRef | null; asked: number }
  /** Main saved `pr` as the mode. */
  | { type: 'saved'; pr: PrRef | null }
  /** Main could not save the mode the person's change number `change` set. */
  | { type: 'saveFailed'; change: number; error: string }
  /** The mode's PR's review loaded, or moved (a push): its range now. */
  | { type: 'headMoved'; base: string; head: string }
  /** The task's sidebar and editor started showing, or the editor dropped a
   *  view it could not show (a commit that is gone): what the mode wants shown, again. */
  | { type: 'reconcile' };

type ReviewModeEffect =
  /** Save the mode in main. */
  | { type: 'persist'; pr: PrRef | null; change: number }
  /** The editor follows the mode's PR: its view, at `at` when that is known to be its range. */
  | { type: 'showPr'; pr: PrRef; at: { base: string; head: string } | null }
  /** The editor leaves the PR: `ended` when the mode ended just now. */
  | { type: 'showWorking'; ended: boolean }
  /** The sidebar's view as the mode starts (on `landOn`, if any) or ends. */
  | { type: 'showSegment'; on: 'enter' | 'exit'; landOn: ReviewLanding | null }
  /** Tell the person the change to `wanted` could not be saved, and that the mode is `held` still. */
  | { type: 'saveFailed'; error: string; wanted: PrRef | null; held: PrRef | null };

const UNKNOWN: ReviewModeState = { mode: undefined, saved: undefined, changes: 0 };

type Step = { state: ReviewModeState; effects: ReviewModeEffect[] };

const sameRef = (a: Mode, b: Mode): boolean =>
  a === b || (!!a && !!b && a.provider === b.provider && a.number === b.number);

const ref = ({ provider, number }: PrRef): PrRef => ({ provider, number });

/** What the surface does as the mode goes from `from` to `to`. */
function shown(from: Mode, to: PrRef | null, landOn: ReviewLanding | null): ReviewModeEffect[] {
  if (sameRef(from, to)) return landOn ? [{ type: 'showSegment', on: 'enter', landOn }] : [];
  if (!to) {
    // Unknown to normal: nothing was shown for a mode.
    if (!from) return [];
    return [
      { type: 'showWorking', ended: true },
      { type: 'showSegment', on: 'exit', landOn: null },
    ];
  }
  const show: ReviewModeEffect = { type: 'showPr', pr: to, at: null };
  // From another PR the sidebar stays where it is, unless a landing was asked for.
  if (from && !landOn) return [show];
  return [{ type: 'showSegment', on: 'enter', landOn }, show];
}

/** `state` with main known to hold `pr`. */
const saved = (state: ReviewModeState, pr: PrRef | null): ReviewModeState =>
  state.saved !== undefined && sameRef(state.saved, pr) ? state : { ...state, saved: pr };

function reduceReviewMode(state: ReviewModeState, event: ReviewModeEvent): Step {
  switch (event.type) {
    case 'enter': {
      const pr = ref(event.pr);
      const effects = shown(state.mode, pr, event.landOn ?? null);
      if (sameRef(state.mode, pr)) return { state, effects };
      const changes = state.changes + 1;
      return {
        state: { ...state, mode: pr, changes },
        effects: [{ type: 'persist', pr, change: changes }, ...effects],
      };
    }
    case 'exit': {
      if (state.mode === null) return { state, effects: [] };
      const changes = state.changes + 1;
      return {
        state: { ...state, mode: null, changes },
        effects: [{ type: 'persist', pr: null, change: changes }, ...shown(state.mode, null, null)],
      };
    }
    case 'loaded': {
      // Asked before the person's last change: main read it before that change reached it.
      if (event.asked !== state.changes) return { state, effects: [] };
      const effects = shown(state.mode, event.mode, null);
      if (state.mode !== undefined && sameRef(state.mode, event.mode)) {
        return { state: saved(state, event.mode), effects };
      }
      return { state: { ...state, mode: event.mode, saved: event.mode }, effects };
    }
    case 'saved':
      return { state: saved(state, event.pr), effects: [] };
    case 'saveFailed': {
      // An earlier change's save: the latest one's outcome decides.
      if (event.change !== state.changes) return { state, effects: [] };
      const held = state.saved ?? null;
      return {
        state: { ...state, mode: held },
        effects: [
          { type: 'saveFailed', error: event.error, wanted: state.mode ?? null, held },
          ...shown(state.mode, held, null),
        ],
      };
    }
    case 'headMoved':
      return {
        state,
        effects: state.mode
          ? [{ type: 'showPr', pr: state.mode, at: { base: event.base, head: event.head } }]
          : [],
      };
    case 'reconcile':
      return {
        state,
        effects: [
          state.mode
            ? { type: 'showPr', pr: state.mode, at: null }
            : { type: 'showWorking', ended: false },
        ],
      };
  }
}

/**
 * What review mode moves while a task shows: its editor's view and its
 * sidebar's view. The machine says when; the surface applies its own rules
 * to what it shows now (a commit picked in History stays, Details is left
 * alone).
 */
export interface ReviewSurface {
  /** Follow the mode's PR. `signal` aborts once the mode moves on or the
   *  surface detaches: a load still under way then shows and says nothing. */
  showPr(pr: PrRef, at: { base: string; head: string } | null, signal: AbortSignal): void;
  /** Out of review mode: never a PR's view, and back to the working tree when it `ended` just now. */
  showWorking(ended: boolean): void;
  /** The mode started (land on `landOn`, else where the sidebar's rules say) or ended. */
  showSegment(on: 'enter' | 'exit', landOn: ReviewLanding | null): void;
}

interface ReviewModes {
  /**
   * Per task: the PR it is in review mode for; null in normal mode, absent
   * until main has said (or the person picked one).
   */
  modes: Record<string, PrRef | null>;
  /** Enter review mode for `pr`, on `landOn` if given (null exits it): shown at once, saved behind. */
  setMode: (taskId: string, pr: PrRef | null, landOn?: ReviewLanding) => void;
  /** Before asking main for the task's mode: the token `settle` takes back. */
  ask: (taskId: string) => number;
  /**
   * Main's answer to an `ask`. Dropped when the person changed the mode since
   * (`setMode`): the answer was read before their change reached main.
   */
  settle: (taskId: string, mode: PrRef | null, asked: number) => void;
  /** The mode's PR's review loaded or moved: the editor follows it there. */
  headMoved: (taskId: string, range: { base: string; head: string }) => void;
  /** The task's sidebar and editor show: brought in line with its mode now, and moved with it until the returned detach. */
  attach: (taskId: string, surface: ReviewSurface) => Unsubscribe;
  /** The editor dropped a view it could not show: bring it in line with the mode again. */
  reconcile: (taskId: string) => void;
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const useReviewModes = create<ReviewModes>((set, get) => {
  const states = new Map<string, ReviewModeState>();
  const surfaces = new Map<string, ReviewSurface>();
  /** Per task: the PR view its mode last asked for. A later ask, the mode ending and a detach all end it. */
  const shows = new Map<string, Generation>();
  const showsOf = (taskId: string): Generation => {
    let shown = shows.get(taskId);
    if (!shown) shows.set(taskId, (shown = createGeneration()));
    return shown;
  };

  /** Events not yet taken; one being taken is at the front until its effects have run. */
  const queue: { taskId: string; event: ReviewModeEvent }[] = [];
  const dispatch = (taskId: string, event: ReviewModeEvent): void => {
    queue.push({ taskId, event });
    if (queue.length > 1) return;
    for (let next = queue[0]; next; queue.shift(), next = queue[0]) take(next.taskId, next.event);
  };
  const take = (taskId: string, event: ReviewModeEvent): void => {
    const before = states.get(taskId) ?? UNKNOWN;
    const { state, effects } = reduceReviewMode(before, event);
    states.set(taskId, state);
    if (state.mode !== before.mode && state.mode !== undefined) {
      set({ modes: { ...get().modes, [taskId]: state.mode } });
    }
    for (const effect of effects) run(taskId, effect);
  };

  const persist = async (taskId: string, pr: PrRef | null, change: number): Promise<void> => {
    try {
      unwrap(await ipc().prReviewSetMode({ taskId, pr }));
      dispatch(taskId, { type: 'saved', pr });
    } catch (error) {
      dispatch(taskId, { type: 'saveFailed', change, error: errorText(error) });
    }
  };

  const run = (taskId: string, effect: ReviewModeEffect): void => {
    const surface = surfaces.get(taskId);
    switch (effect.type) {
      case 'persist':
        void persist(taskId, effect.pr, effect.change);
        return;
      case 'saveFailed':
        toast.error('Could not save review mode', {
          description: `Still ${effect.held ? 'in' : 'out of'} review mode: ${effect.error}`,
          action: { label: 'Retry', onClick: () => get().setMode(taskId, effect.wanted) },
        });
        return;
      case 'showPr': {
        const { signal } = showsOf(taskId).begin();
        surface?.showPr(effect.pr, effect.at, signal);
        return;
      }
      case 'showWorking':
        showsOf(taskId).end();
        surface?.showWorking(effect.ended);
        return;
      case 'showSegment':
        surface?.showSegment(effect.on, effect.landOn);
        return;
    }
  };

  return {
    modes: {},
    setMode: (taskId, pr, landOn) =>
      dispatch(taskId, pr ? { type: 'enter', pr, landOn } : { type: 'exit' }),
    ask: (taskId) => (states.get(taskId) ?? UNKNOWN).changes,
    settle: (taskId, mode, asked) => dispatch(taskId, { type: 'loaded', mode, asked }),
    headMoved: (taskId, range) => dispatch(taskId, { type: 'headMoved', ...range }),
    attach: (taskId, surface) => {
      surfaces.set(taskId, surface);
      dispatch(taskId, { type: 'reconcile' });
      return () => {
        if (surfaces.get(taskId) !== surface) return;
        surfaces.delete(taskId);
        showsOf(taskId).end();
      };
    },
    reconcile: (taskId) => dispatch(taskId, { type: 'reconcile' }),
  };
});

/** The task's review-mode PR as far as Dash knows: undefined until main has said. */
export const modeOf = (taskId: string): PrRef | null | undefined =>
  useReviewModes.getState().modes[taskId];
