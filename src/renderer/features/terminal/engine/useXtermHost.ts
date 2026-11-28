/**
 * The one place a terminal meets React (D10): hosting a session in a pane's
 * container, and the session events a pane renders. Thin on purpose: the
 * rules live in `paneHost.ts` (with `restartOverlay.ts`) and `resizeVeil.ts`, where
 * Node tests reach them.
 */
import { useEffect, useRef, useState, type RefObject } from 'react';
import type { ISearchOptions, ISearchResultChangeEvent, SearchAddon } from '@xterm/addon-search';
import type { PermissionMode } from '@shared/types';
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

/** Minimum drawer height (px) for a side-car TUI's CTA start screen. */
const MIN_TUI_DRAWER_PX = 300;
/** Rough canvas px (52 cols × ~8px) if the real measurement never lands. */
const TUI_COLS_FALLBACK_PX = 420;

/**
 * Sizes the drawer around the active side-car TUI tab (`tuiId`, null when the
 * active tab is no TUI): grows it so the CTA screen fits, and reports the
 * pinned canvas's width so the host can hug it. The canvas lays out a frame or
 * two after the attach, so it is measured over a few frames, with a rough
 * fallback. Reports false when no TUI is active and on unmount (a task
 * switch), so the panel restores.
 */
export function useTuiDrawer(
  tuiId: string | null,
  onEnsureHeight?: (px: number) => void,
  onTuiActiveChange?: (active: boolean, canvasPx?: number) => void,
): void {
  useEffect(() => {
    if (tuiId === null) {
      onTuiActiveChange?.(false);
      return;
    }
    onEnsureHeight?.(MIN_TUI_DRAWER_PX);
    let raf = 0;
    let tries = 0;
    const measure = () => {
      const px = sessionRegistry.get(tuiId)?.getCanvasWidthPx() ?? 0;
      if (px > 0) onTuiActiveChange?.(true, px);
      else if (tries++ < 8) raf = requestAnimationFrame(measure);
      else onTuiActiveChange?.(true, TUI_COLS_FALLBACK_PX);
    };
    raf = requestAnimationFrame(measure);
    return () => cancelAnimationFrame(raf);
  }, [tuiId, onEnsureHeight, onTuiActiveChange]);
  useEffect(() => () => onTuiActiveChange?.(false), [onTuiActiveChange]);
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
