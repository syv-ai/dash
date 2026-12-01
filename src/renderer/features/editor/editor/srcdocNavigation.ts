/*
 * One srcdoc navigation at a time for the preview's frame (`PreviewFrame`).
 * The sandboxed frame runs in a process of its own, and Chromium drops a
 * srcdoc navigation that lands while the frame's first one is still committing
 * in a newly started process: the frame keeps the first document. A preview
 * mounts before its buffer has loaded (an empty page) and gets the text a
 * moment later, so the first preview after launch stayed blank, more often
 * under load. A document that changes while the frame loads waits for its
 * load, and only the newest is given.
 */

export interface SrcdocState {
  /** The document the frame was given. */
  given: string;
  /** The document wanted now; given once the frame has loaded. */
  latest: string;
  /** The frame is loading `given`. */
  loading: boolean;
}

export type SrcdocEvent = { type: 'want'; doc: string } | { type: 'loaded' };

/** A frame mounted with `doc`: it is loading it. */
export function mountedWith(doc: string): SrcdocState {
  return { given: doc, latest: doc, loading: true };
}

export function srcdocNavigation(state: SrcdocState, event: SrcdocEvent): SrcdocState {
  if (event.type === 'want') {
    if (state.loading) return state.latest === event.doc ? state : { ...state, latest: event.doc };
    return event.doc === state.given ? state : mountedWith(event.doc);
  }
  if (!state.loading) return state;
  return state.latest === state.given ? { ...state, loading: false } : mountedWith(state.latest);
}
