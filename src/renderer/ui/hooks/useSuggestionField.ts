import {
  useCallback,
  useMemo,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type RefObject,
} from 'react';

/** The `@…` or `/…` being typed: where its trigger character is and what follows it. */
export interface SuggestionQuery {
  start: number;
  query: string;
}

/** What a trigger means in the text: which query the caret is in, what matches it,
 *  and the text once an item is picked. Pure, so each grammar is tested on its own. */
export interface SuggestionTrigger<T> {
  /** The query the caret is in, or null. */
  at: (text: string, caret: number) => SuggestionQuery | null;
  /** The items matching `query`, in the order the list shows them. */
  filter: (items: readonly T[], query: string) => readonly T[];
  /** What an item inserts, which is also its key in the list. */
  value: (item: T) => string;
  /** `text` with the query at `at` (typed up to `caret`) replaced by `value`. */
  insert: (
    text: string,
    at: SuggestionQuery,
    caret: number,
    value: string,
  ) => { text: string; caret: number };
}

/** No row highlighted yet: the next query starts at the top. */
const AT_TOP = { start: -1, index: 0 };

/** The row `step` (±1) from `active` among `count`, wrapping round. */
export const nextSuggestion = (active: number, step: 1 | -1, count: number): number =>
  count === 0 ? 0 : (active + step + count) % count;

/**
 * Completion for a controlled textarea (an @mention, a /command): what the
 * menu lists, the highlighted row, and the key handling (↑↓ move, ↵ or ⇥ pick,
 * Esc closes and keeps the text) the field runs before its own. Without a
 * source it is inert. Pairs with `SuggestionMenu`.
 */
export function useSuggestionField<T>({
  field,
  text,
  setText,
  trigger,
  source,
}: {
  field: RefObject<HTMLTextAreaElement | null>;
  text: string;
  setText: (text: string) => void;
  trigger: SuggestionTrigger<T>;
  source: readonly T[] | undefined;
}) {
  const [caret, setCaret] = useState(0);
  // The highlighted row, for the query whose trigger is at `start`: a new
  // query starts at the top of the list.
  const [pointer, setPointer] = useState(AT_TOP);
  // The trigger the person closed the menu on: it stays shut until they type another.
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);

  const query = useMemo(
    () => (source?.length ? trigger.at(text, caret) : null),
    [source, trigger, text, caret],
  );
  const items = useMemo(
    () => (query && source ? trigger.filter(source, query.query) : []),
    [source, trigger, query],
  );
  // Within the list as it narrows.
  const active =
    query && pointer.start === query.start
      ? Math.min(pointer.index, Math.max(items.length - 1, 0))
      : 0;
  const setActive = useCallback(
    (index: number) => setPointer({ start: query?.start ?? -1, index }),
    [query],
  );
  // Once no query is being typed, the next starts afresh, though its trigger
  // may sit where the last one did: at the top, and open even if that one was
  // closed. Adjusted while rendering.
  if (!query && dismissedAt !== null) setDismissedAt(null);
  if (!query && pointer !== AT_TOP) setPointer(AT_TOP);
  const open = !!query && items.length > 0 && dismissedAt !== query.start;

  /** Read the caret after an edit or a move. */
  const track = useCallback(() => {
    const el = field.current;
    if (el) setCaret(el.selectionStart ?? el.value.length);
  }, [field]);

  const onChange = useCallback(
    (e: ChangeEvent<HTMLTextAreaElement>) => {
      setText(e.target.value);
      track();
    },
    [setText, track],
  );

  const pick = useCallback(
    (value: string) => {
      if (!query) return;
      const next = trigger.insert(text, query, caret, value);
      setText(next.text);
      setCaret(next.caret);
      // Put the caret after the value once React has written the text.
      requestAnimationFrame(() => {
        const el = field.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(next.caret, next.caret);
      });
    },
    [trigger, query, text, caret, setText, field],
  );

  const close = useCallback(() => {
    if (query) setDismissedAt(query.start);
  }, [query]);

  /** Run first in the field's keydown; true when the menu took the key. */
  const onKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
      if (!open || e.metaKey || e.ctrlKey || e.altKey) return false;
      const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
      if (step) {
        e.preventDefault();
        setActive(nextSuggestion(active, step, items.length));
        return true;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        pick(trigger.value(items[active]!));
        return true;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
        return true;
      }
      return false;
    },
    [open, items, active, setActive, pick, trigger, close],
  );

  return {
    open,
    items,
    active,
    setActive,
    pick,
    close,
    onChange,
    /** The field's `onSelect`: a caret moved by keys or the pointer. */
    onSelect: track,
    onKeyDown,
  };
}
