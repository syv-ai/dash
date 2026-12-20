import { useCallback, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { useChordKeys } from './bindings';
import { CURSOR_SKIP } from './focus';
import { LIST_SEARCH } from './paneCommands';
import { useCommandHandlers } from './usePane';

/** The key a search box takes from the person, or null to leave it to the field. */
export type ListSearchKey = 'clear' | 'fold' | 'toList' | null;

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
 * none folds the box away and goes to the list; ↓ and Enter go to the list. Home, End and the rest are the
 * caret's. A key that ends an IME composition is the IME's (Chromium reports
 * it as keyCode 229).
 */
export function listSearchKey(e: KeyFacts, query: string): ListSearchKey {
  if (e.isComposing || e.keyCode === 229) return null;
  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return null;
  if (e.key === 'Escape') return query ? 'clear' : 'fold';
  if (e.key === 'ArrowDown' || e.key === 'Enter') return 'toList';
  return null;
}

/** What a view hands its `SearchField`: whether it is unfolded, the input's wiring, and the chord for its tooltip. */
export interface ListSearchField {
  open: boolean;
  inputProps: {
    ref: (el: HTMLInputElement | null) => void;
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void;
  } & typeof CURSOR_SKIP;
  shortcut: readonly string[] | undefined;
}

/** What a view hands its `SearchToggle`, the icon in its top row that unfolds the box. */
export interface ListSearchToggle {
  ref: (el: HTMLButtonElement | null) => void;
  pressed: boolean;
  onClick: () => void;
  shortcut: readonly string[] | undefined;
}

/**
 * A task sidebar view's search box: folded to its toggle until asked for, by
 * the toggle or by `list.search` (⌘F in the sidebar's list), which unfolds it
 * and focuses it, its text selected, while it is on the page. It stays
 * unfolded while it holds text (`filled`, the query by default). The toggle
 * folds it again and clears it (`onClear`, the query by default); so does
 * Escape on an empty box, which goes to the list, the roving tab stop inside
 * `listRef`, as ↓ and Enter do. The box is never the pane's cursor, so coming
 * back to the pane lands on the list. Set `offerRef` on an element the view
 * keeps mounted.
 */
export function useListSearch({
  query,
  onQuery,
  listRef,
  filled = query !== '',
  onClear = () => onQuery(''),
}: {
  query: string;
  onQuery: (text: string) => void;
  listRef: RefObject<HTMLElement | null>;
  filled?: boolean;
  onClear?: () => void;
}): {
  offerRef: ReturnType<typeof useCommandHandlers>;
  field: ListSearchField;
  toggle: ListSearchToggle;
} {
  const input = useRef<HTMLInputElement | null>(null);
  const toggleButton = useRef<HTMLButtonElement | null>(null);
  const [unfolded, setUnfolded] = useState(false);
  const open = unfolded || filled;
  const reveal = useCallback(() => {
    // Committed first: folded, the box is `visibility: hidden` and takes no focus.
    flushSync(() => setUnfolded(true));
    input.current?.focus();
    input.current?.select();
  }, []);
  const handlers = useMemo(
    () => ({
      // Read at the key: a view in its empty state shows no box, and the chord is inert.
      get [LIST_SEARCH]() {
        return input.current?.isConnected ? reveal : undefined;
      },
    }),
    [reveal],
  );
  const offerRef = useCommandHandlers(handlers);
  const shortcut = useChordKeys(LIST_SEARCH);
  const ref = useCallback((el: HTMLInputElement | null) => {
    input.current = el;
  }, []);
  const toggleRef = useCallback((el: HTMLButtonElement | null) => {
    toggleButton.current = el;
  }, []);
  const listStop = () => listRef.current?.querySelector<HTMLElement>('[tabindex="0"]') ?? null;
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
    } else if (action === 'fold') {
      e.preventDefault();
      e.stopPropagation();
      setUnfolded(false);
      // Focus leaves the box before it hides, for the list or, with none, the toggle.
      (listStop() ?? toggleButton.current)?.focus();
    } else if (action === 'toList') {
      const stop = listStop();
      if (!stop) return;
      e.preventDefault();
      stop.focus();
    }
  };
  const onToggle = () => {
    if (!open) return reveal();
    onClear();
    setUnfolded(false);
  };
  return {
    offerRef,
    field: { open, inputProps: { ref, onKeyDown, ...CURSOR_SKIP }, shortcut },
    toggle: { ref: toggleRef, pressed: open, onClick: onToggle, shortcut },
  };
}
