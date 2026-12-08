import type { DetachedInfo, TerminalSessionManager } from './TerminalSessionManager';
import { RestartOverlay } from './restartOverlay';

/** What an agent pane renders from its session while it hosts it. */
export interface PaneSink {
  /** The restart overlay shows (see RestartOverlay). */
  overlay(shown: boolean): void;
  detached(info: DetachedInfo | null): void;
  findKey(): void;
}

/** The part of a session a pane drives. */
export type HostedSession = Pick<
  TerminalSessionManager,
  'onRestarting' | 'onReady' | 'onDetached' | 'setOnFindKey' | 'attach'
>;

/**
 * Hosts `session` in an agent pane's `container`: the pane's callbacks first,
 * so the attach's own restart detection reaches them, then the attach, which
 * takes the keyboard unless `autoFocus` is false.
 * Returns the teardown: it unregisters every callback, cancels the overlay's
 * pending hide and ends with `detach` (the registry's).
 */
export function hostPane(
  session: HostedSession,
  container: HTMLElement,
  sink: PaneSink,
  detach: () => void,
  { autoFocus = true }: { autoFocus?: boolean } = {},
): () => void {
  const overlay = new RestartOverlay((shown) => sink.overlay(shown));
  session.onRestarting(() => overlay.restarting());
  session.onReady(() => overlay.ready());
  session.onDetached((info) => sink.detached(info));
  // xterm takes the keys while focused, so find is intercepted in the session.
  session.setOnFindKey(() => sink.findKey());
  void session.attach(container, { autoFocus });
  return () => {
    session.onRestarting(null);
    session.onReady(null);
    session.setOnFindKey(null);
    session.onDetached(null);
    overlay.dispose();
    detach();
  };
}
