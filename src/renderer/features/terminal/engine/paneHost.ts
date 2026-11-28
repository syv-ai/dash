import type { DetachedInfo, TerminalSessionManager } from './TerminalSessionManager';

/** What an agent pane hears from its session while it hosts it. */
export interface PaneSink {
  restarting(): void;
  ready(): void;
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
 * so the attach's own restart detection reaches them, then the attach.
 * Returns the teardown, which ends with `detach` (the registry's).
 */
export function hostPane(
  session: HostedSession,
  container: HTMLElement,
  sink: PaneSink,
  detach: () => void,
): () => void {
  session.onRestarting(() => sink.restarting());
  session.onReady(() => sink.ready());
  session.onDetached((info) => sink.detached(info));
  // xterm takes the keys while focused, so find is intercepted in the session.
  session.setOnFindKey(() => sink.findKey());
  void session.attach(container);
  return () => {
    session.setOnFindKey(null);
    session.onDetached(null);
    detach();
  };
}
