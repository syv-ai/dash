import { useCallback, useMemo, useRef, type KeyboardEvent, type RefObject } from 'react';
import { useChordKeys } from './bindings';
import { CURSOR_SKIP } from './focus';
import { LIST_SEARCH } from './paneCommands';
import { useCommandHandlers } from './usePane';

/** The key a search box takes from the person, or null to leave it to the field. */
export type ListSearchKey = 'clear' | 'toList' | null;

interface KeyFacts {
  key: string;
  isComposing: boolean;
  keyCode: number;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/**
 * What a key in a view's search box does: Escape clears a query, and with
 * none goes to the list, as ↓ and Enter do. Home, End and the rest are the
 * caret's. A key that ends an IME composition is the IME's (Chromium reports
 * it as keyCode 229).
 */
export function listSearchKey(e: KeyFacts, query: string): ListSearchKey {
  if (e.isComposing || e.keyCode === 229) return null;
  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return null;
  if (e.key === 'Escape') return query ? 'clear' : 'toList';
  if (e.key === 'ArrowDown' || e.key === 'Enter') return 'toList';
  return null;
}

/** What a view hands its `SearchField`: the input's wiring, and the chord for its tooltip. */
export interface ListSearchField {
  inputProps: {
    ref: (el: HTMLInputElement | null) => void;
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void;
  } & typeof CURSOR_SKIP;
  shortcut: readonly string[] | undefined;
}

/**
 * A task sidebar view's search box keys: the view answers `list.search` (⌘F
 * in the sidebar's list) by focusing it, its text selected, while it is on
 * the page; Escape, ↓ and Enter as `listSearchKey` says, the list being the
 * roving tab stop inside `listRef`. The box is never the pane's cursor, so
 * coming back to the pane lands on the list. Set `offerRef` on an element the
 * view keeps mounted.
 */
export function useListSearch({
  query,
  onQuery,
  listRef,
}: {
  query: string;
  onQuery: (text: string) => void;
  listRef: RefObject<HTMLElement | null>;
}): { offerRef: ReturnType<typeof useCommandHandlers>; field: ListSearchField } {
  const input = useRef<HTMLInputElement | null>(null);
  const handlers = useMemo(
    () => ({
      // Read at the key: a view in its empty state shows no box, and the chord is inert.
      get [LIST_SEARCH]() {
        const el = input.current;
        if (!el?.isConnected) return undefined;
        return () => {
          el.focus();
          el.select();
        };
      },
    }),
    [],
  );
  const offerRef = useCommandHandlers(handlers);
  const shortcut = useChordKeys(LIST_SEARCH);
  const ref = useCallback((el: HTMLInputElement | null) => {
    input.current = el;
  }, []);
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const action = listSearchKey(
      {
        key: e.key,
        isComposing: e.nativeEvent.isComposing,
        keyCode: e.keyCode,
        metaKey: e.metaKey,
        ctrlKey: e.ctrlKey,
        altKey: e.altKey,
        shiftKey: e.shiftKey,
      },
      query,
    );
    if (action === 'clear') {
      e.preventDefault();
      e.stopPropagation();
      onQuery('');
    } else if (action === 'toList') {
      const stop = listRef.current?.querySelector<HTMLElement>('[tabindex="0"]');
      if (!stop) return;
      e.preventDefault();
      stop.focus();
    }
  };
  return { offerRef, field: { inputProps: { ref, onKeyDown, ...CURSOR_SKIP }, shortcut } };
}
