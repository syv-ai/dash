/**
 * The one place a terminal meets React (one of the few files allowed effects): hosting a session in a pane's
 * container, and the session events a pane renders. Thin on purpose: the
 * rules live in `paneHost.ts` (with `restartOverlay.ts`) and `resizeVeil.ts`, where
 * Node tests reach them.
 */
import { useEffect, useRef, useState, type RefObject } from 'react';
import type { ISearchOptions, ISearchResultChangeEvent, SearchAddon } from '@xterm/addon-search';
import { sessionRegistry } from './SessionRegistry';
import type { DetachedInfo } from './TerminalSessionManager';
import { onDrawerFocusRequest } from '../drawerTabs';
import { hostPane } from './paneHost';
import { ResizeVeil } from './resizeVeil';

export interface AgentPaneHost {
  restarting: boolean;
  detached: DetachedInfo | null;
  searchAddon: SearchAddon | null;
  showSearch: boolean;
  setShowSearch: (show: boolean) => void;
}

/** Hosts agent session `id` in `containerRef` while mounted with it; its attach takes the keyboard unless `autoFocus` is false. */
export function useAgentPaneHost(
  containerRef: RefObject<HTMLDivElement | null>,
  target: { id: string; cwd: string; autoFocus?: boolean },
): AgentPaneHost {
  const { id, cwd, autoFocus = true } = target;
  const [restarting, setRestarting] = useState(false);
  const [detached, setDetached] = useState<DetachedInfo | null>(null);
  const [searchAddon, setSearchAddon] = useState<SearchAddon | null>(null);
  const [showSearch, setShowSearch] = useState(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const session = sessionRegistry.getOrCreate({ id, cwd });
    setSearchAddon(session.getSearchAddon());
    return hostPane(
      session,
      container,
      {
        overlay: setRestarting,
        detached: setDetached,
        findKey: () => setShowSearch(true),
      },
      () => sessionRegistry.detach(id),
      { autoFocus },
    );
  }, [containerRef, id, cwd, autoFocus]);

  return { restarting, detached, searchAddon, showSearch, setShowSearch };
}

/**
 * Hosts drawer tab `tab` in `containerRef` while it is the active tab. The
 * attach takes the focus when `pendingFocus` names the tab (one the user just
 * added), and clears it.
 */
export function useDrawerTabHost(
  containerRef: RefObject<HTMLDivElement | null>,
  tab: { id: string; cwd: string; mainOwned: boolean } | null,
  pendingFocus: RefObject<string | null>,
): void {
  const id = tab?.id ?? null;
  const cwd = tab?.cwd;
  const mainOwned = tab?.mainOwned ?? false;
  useEffect(() => {
    const container = containerRef.current;
    if (!container || id === null || cwd === undefined) return;
    while (container.firstChild) container.removeChild(container.firstChild);
    const session = sessionRegistry.getOrCreate({ id, cwd, shellOnly: true, mainOwned });
    const autoFocus = pendingFocus.current === id;
    if (autoFocus) pendingFocus.current = null;
    void session.attach(container, { autoFocus });
    return () => sessionRegistry.detach(id);
  }, [containerRef, pendingFocus, id, cwd, mainOwned]);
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

/**
 * A terminal's find bar: the input takes the focus with its text selected as
 * the bar opens (so a prior query is overwritten by typing), every change of
 * `query` or `options` searches live, and the addon's match count and
 * position come back.
 */
export function useTerminalSearch(
  searchAddon: SearchAddon,
  inputRef: RefObject<HTMLInputElement | null>,
  query: string,
  options: ISearchOptions,
): ISearchResultChangeEvent {
  const [results, setResults] = useState(NO_RESULTS);
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [inputRef]);
  useEffect(() => {
    const subscription = searchAddon.onDidChangeResults(setResults);
    return () => subscription.dispose();
  }, [searchAddon]);
  useEffect(() => {
    if (query) searchAddon.findNext(query, options);
    else searchAddon.clearDecorations();
  }, [query, options, searchAddon]);
  return results;
}

/**
 * Main asked the task's drawer to surface a tab (a service's Logs button):
 * expand the drawer and, when main respawned that service's PTY under the
 * same id (`reset`), re-link its session without killing the new PTY.
 * `drawerTabsFeed` makes the tab active.
 */
export function useDrawerFocusRequests(taskId: string, onExpand: () => void): void {
  useEffect(
    () =>
      onDrawerFocusRequest(taskId, ({ tabId, reset }) => {
        onExpand();
        if (reset) void sessionRegistry.get(tabId)?.resetForRespawn();
      }),
    [taskId, onExpand],
  );
}
