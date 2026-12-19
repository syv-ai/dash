/*
 * One srcdoc navigation at a time for the preview's frame (`PreviewFrame`).
 * Observed in Electron 42: the sandboxed frame runs in a process of its own,
 * and on the first preview after launch, while that process was still
 * starting, a second srcdoc given about 160 ms after the first never reached
 * the frame (it kept the first document, an empty page, and main got no
 * window-open from its links); the same pair given once the process ran
 * arrived. A preview mounts before its buffer has loaded and gets the text
 * a moment later, so the first preview stayed blank, more often under load.
 * A document that changes while the frame loads now waits for its load, and
 * only the newest is given.
 */

/** How long a document may wait on a load before the frame is made again. */
export const HELD_LIMIT_MS = 5000;

export interface SrcdocState {
  /** The document the frame was given. */
  given: string;
  /** The document wanted now; given once the frame has loaded. */
  latest: string;
  /** The frame is loading `given`. */
  loading: boolean;
  /** When `latest` began waiting on the load, or null when nothing waits. */
  heldSince: number | null;
  /** The frame's generation: a new one is a new frame element. */
  frame: number;
}

export type SrcdocEvent =
  | { type: 'want'; doc: string; at: number }
  | { type: 'loaded' }
  | { type: 'stalled' };

/** A frame mounted with `doc`: it is loading it. */
export function mountedWith(doc: string): SrcdocState {
  return { given: doc, latest: doc, loading: true, heldSince: null, frame: 0 };
}

/** When a held document's load counts as stalled, or null when nothing is held. */
export function stallDeadline(state: SrcdocState): number | null {
  return state.heldSince === null ? null : state.heldSince + HELD_LIMIT_MS;
}

const give = (state: SrcdocState, doc: string, frame = state.frame): SrcdocState => ({
  given: doc,
  latest: doc,
  loading: true,
  heldSince: null,
  frame,
});

/** The frame's next state: what it is given, and when, as documents are wanted and loads land. */
export function srcdocNavigation(state: SrcdocState, event: SrcdocEvent): SrcdocState {
  switch (event.type) {
    case 'want':
      if (!state.loading) return event.doc === state.given ? state : give(state, event.doc);
      if (event.doc === state.latest) return state;
      if (event.doc === state.given) return { ...state, latest: event.doc, heldSince: null };
      return { ...state, latest: event.doc, heldSince: state.heldSince ?? event.at };
    case 'loaded':
      if (!state.loading) return state;
      return state.latest === state.given
        ? { ...state, loading: false }
        : give(state, state.latest);
    case 'stalled':
      // A load that never comes (the frame's process gone, say) would hold the
      // document for good: a new frame element starts its own navigation.
      return state.heldSince === null ? state : give(state, state.latest, state.frame + 1);
  }
}
