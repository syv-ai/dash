/**
 * The one place a terminal meets React (D10): hosting a session in a pane's
 * container, and the session events a pane renders. Thin on purpose: the
 * rules live in `paneHost.ts`, `restartOverlay.ts` and `resizeVeil.ts`, where
 * Node tests reach them.
 */
import { useEffect, useRef, useState, type RefObject } from 'react';
import type { ISearchResultChangeEvent, SearchAddon } from '@xterm/addon-search';
import type { PermissionMode } from '@shared/types';
import { sessionRegistry } from './SessionRegistry';
import type { DetachedInfo } from './TerminalSessionManager';
import { hostPane } from './paneHost';
import { RestartOverlay } from './restartOverlay';
import { ResizeVeil } from './resizeVeil';

export interface AgentPaneHost {
  restarting: boolean;
  detached: DetachedInfo | null;
  searchAddon: SearchAddon | null;
  showSearch: boolean;
  setShowSearch: (show: boolean) => void;
}

/** Hosts agent session `id` in `containerRef` while mounted with it. */
export function useAgentPaneHost(
  containerRef: RefObject<HTMLDivElement | null>,
  target: { id: string; cwd: string; permissionMode?: PermissionMode },
): AgentPaneHost {
  const { id, cwd, permissionMode } = target;
  const [restarting, setRestarting] = useState(false);
  const [detached, setDetached] = useState<DetachedInfo | null>(null);
  const [searchAddon, setSearchAddon] = useState<SearchAddon | null>(null);
  const [showSearch, setShowSearch] = useState(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const session = sessionRegistry.getOrCreate({ id, cwd, permissionMode });
    const overlay = new RestartOverlay(setRestarting);
    setSearchAddon(session.getSearchAddon());
    return hostPane(
      session,
      container,
      {
        restarting: () => overlay.restarting(),
        ready: () => overlay.ready(),
        detached: setDetached,
        findKey: () => setShowSearch(true),
      },
      () => sessionRegistry.detach(id),
    );
  }, [containerRef, id, cwd, permissionMode]);

  return { restarting, detached, searchAddon, showSearch, setShowSearch };
}

/**
 * Hosts drawer tab `tab` in `containerRef` while it is the active tab. The
 * attach takes the focus when `pendingFocus` names the tab (one the user just
 * added), and clears it.
 */
export function useDrawerTabHost(
  containerRef: RefObject<HTMLDivElement | null>,
  tab: { id: string; cwd: string; isTui: boolean } | null,
  pendingFocus: RefObject<string | null>,
): void {
  const id = tab?.id ?? null;
  const cwd = tab?.cwd;
  const isTui = tab?.isTui ?? false;
  useEffect(() => {
    const container = containerRef.current;
    if (!container || id === null || cwd === undefined) return;
    while (container.firstChild) container.removeChild(container.firstChild);
    const session = sessionRegistry.getOrCreate({ id, cwd, shellOnly: true, isTui });
    const autoFocus = pendingFocus.current === id;
    if (autoFocus) pendingFocus.current = null;
    void session.attach(container, { autoFocus });
    return () => sessionRegistry.detach(id);
  }, [containerRef, pendingFocus, id, cwd, isTui]);
}

/** Focuses terminal `id` when its drawer goes from collapsed to expanded. */
export function useFocusOnExpand(collapsed: boolean, id: string | null): void {
  const wasCollapsed = useRef(collapsed);
  useEffect(() => {
    const expanded = wasCollapsed.current && !collapsed;
    wasCollapsed.current = collapsed;
    if (!expanded || !id) return;
    const session = sessionRegistry.get(id);
    if (session) requestAnimationFrame(() => session.focus());
  }, [collapsed, id]);
}

/** Whether terminal `id`'s veil shows: from its grid starting to change size
 *  until the fit and the program's redraw have settled (`ResizeVeil`). */
export function useResizeVeil(id: string | null): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!id) return;
    const veil = new ResizeVeil(setShown);
    const off = sessionRegistry.onActivity(id, (activity) => veil.report(activity));
    return () => {
      off();
      veil.dispose();
      setShown(false);
    };
  }, [id]);
  return shown;
}

const NO_RESULTS: ISearchResultChangeEvent = { resultIndex: -1, resultCount: 0 };

/** The search addon's match count and position, as it reports them. */
export function useSearchResults(searchAddon: SearchAddon): ISearchResultChangeEvent {
  const [results, setResults] = useState(NO_RESULTS);
  useEffect(() => {
    const subscription = searchAddon.onDidChangeResults(setResults);
    return () => subscription.dispose();
  }, [searchAddon]);
  return results;
}
