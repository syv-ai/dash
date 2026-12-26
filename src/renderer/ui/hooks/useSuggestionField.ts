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
export interface SuggestionTrigger<T, S = readonly T[]> {
  /** The query the caret is in, or null. */
  at: (text: string, caret: number) => SuggestionQuery | null;
  /** The items of `source` matching `query`, whose trigger is at `start`, in the order the list shows them. */
  filter: (source: S, query: string, start: number) => readonly T[];
  /** Whether the list opens with this top item highlighted, for Enter to pick. Where it
   *  isn't, Enter stays the field's until an arrow has moved to a row. Highlighted by default. */
  leads?: (item: T, query: SuggestionQuery) => boolean;
  /** Whether more may be typed right after an item (a folder's path), so Tab leaves no space after it. */
  goesOn?: (item: T) => boolean;
  /** Whether `query` is all of an item already, where Enter on it is then the field's. */
  isWhole?: (item: T, query: string) => boolean;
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

/** The highlighted row, for the query it was moved to in: one typed on starts at the top. */
interface SuggestionPointer extends SuggestionQuery {
  index: number;
}

/** What the field remembers between renders: the row the person moved to,
 *  and the trigger they closed the list on (shut while the caret stays in
 *  that query). */
export interface SuggestionMemory {
  pointer: SuggestionPointer;
  closedAt: number | null;
}

/** Nothing remembered: the next query starts at the top, open. */
export const FRESH_SUGGESTIONS: SuggestionMemory = {
  pointer: { start: -1, query: '', index: 0 },
  closedAt: null,
};

/** No row is highlighted. */
const NO_ROW = -1;

/**
 * What the list shows for `query` (null when none is being typed) with `count`
 * matches: whether it is open and which row is highlighted, kept within the
 * list as it narrows; before the person moves that is the top one if it `leads`. `memory` is what to remember next: once no query is
 * typed it is fresh, so the next starts at the top and open, though its
 * trigger may sit where the last one did; and a list closed on one trigger
 * opens again once the caret is in another.
 */
export function suggestionState({
  query,
  count,
  leads = true,
  memory,
}: {
  query: SuggestionQuery | null;
  count: number;
  leads?: boolean;
  memory: SuggestionMemory;
}): { open: boolean; active: number; memory: SuggestionMemory } {
  if (!query) return { open: false, active: 0, memory: FRESH_SUGGESTIONS };
  const kept =
    memory.closedAt === null || memory.closedAt === query.start
      ? memory
      : { ...memory, closedAt: null };
  const { pointer, closedAt } = kept;
  const isItsOwn = pointer.start === query.start && pointer.query === query.query;
  const top = leads ? 0 : NO_ROW;
  const active = isItsOwn ? Math.min(pointer.index, Math.max(count - 1, 0)) : top;
  return { open: count > 0 && closedAt !== query.start, active, memory: kept };
}

/** `memory` with row `index` of `query`'s list highlighted. */
export const pointTo = (
  memory: SuggestionMemory,
  query: SuggestionQuery,
  index: number,
): SuggestionMemory => ({ ...memory, pointer: { ...query, index } });

/** `memory` with `query`'s list closed. */
export const close = (memory: SuggestionMemory, query: SuggestionQuery): SuggestionMemory => ({
  ...memory,
  closedAt: query.start,
});

/** The row `step` (±1) from `active` among `count`, wrapping round; from no row, the first or the last. */
export function nextSuggestion(active: number, step: 1 | -1, count: number): number {
  if (count === 0) return 0;
  const from = active === NO_ROW && step === -1 ? 0 : active;
  return (from + step + count) % count;
}

/** What a key does to an open list: move the highlight, pick a row, or close
 *  it (the text stays as typed). Null leaves the key to the field. */
export type SuggestionKey = { move: number } | { pick: number } | 'close' | null;

export function suggestionKey(
  key: Pick<globalThis.KeyboardEvent, 'key' | 'shiftKey' | 'metaKey' | 'ctrlKey' | 'altKey'>,
  { open, active, count }: { open: boolean; active: number; count: number },
): SuggestionKey {
  if (!open || key.shiftKey || key.metaKey || key.ctrlKey || key.altKey) return null;
  if (key.key === 'ArrowDown') return { move: nextSuggestion(active, 1, count) };
  if (key.key === 'ArrowUp') return { move: nextSuggestion(active, -1, count) };
  if (key.key === 'Tab') return { pick: Math.max(active, 0) };
  if (key.key === 'Enter') return active === NO_ROW ? null : { pick: active };
  if (key.key === 'Escape') return 'close';
  return null;
}

/**
 * Completion for a controlled textarea (an @mention, a /command): what the
 * menu lists, the highlighted row, and the key handling the field runs before
 * its own (Esc closes and keeps the text). Without a source it is inert. Pairs with `SuggestionMenu`.
 */
export function useSuggestionField<T, S = readonly T[]>({
  field,
  text,
  setText,
  trigger,
  source,
  onPicked,
  onRun,
}: {
  field: RefObject<HTMLTextAreaElement | null>;
  text: string;
  /** `edit` is the person's own edit; none when a pick wrote the text. */
  setText: (text: string, edit?: ChangeEvent<HTMLTextAreaElement>) => void;
  trigger: SuggestionTrigger<T, S>;
  source: S | undefined;
  onPicked?: (item: T) => void;
  /** Enter picked an item that opens the text: once that is written, it is run. Without it, Enter only writes it. */
  onRun?: () => void;
}) {
  // With the text it was read in: one put in the field from outside (a quote, a sent draft) has no caret yet.
  const [seen, setSeen] = useState({ text, caret: 0 });
  const { caret } = seen;
  const [memory, setMemory] = useState(FRESH_SUGGESTIONS);

  const query = useMemo(
    () => (source && seen.text === text ? trigger.at(text, seen.caret) : null),
    [source, trigger, text, seen],
  );
  const items = useMemo(
    () => (query && source ? trigger.filter(source, query.query, query.start) : []),
    [source, trigger, query],
  );
  const leads = !query || !items[0] || (trigger.leads?.(items[0], query) ?? true);
  const shown = suggestionState({ query, count: items.length, leads, memory });
  // Set while rendering: the pattern React's docs give for state adjusted from an earlier render.
  if (shown.memory !== memory) setMemory(shown.memory);
  const { open, active } = shown;

  const setActive = useCallback(
    (index: number) => {
      if (query) setMemory((was) => pointTo(was, query, index));
    },
    [query],
  );

  /** Read the caret after an edit or a move. */
  const track = useCallback(() => {
    const el = field.current;
    if (el) setSeen({ text: el.value, caret: el.selectionStart ?? el.value.length });
  }, [field]);

  const onChange = useCallback(
    (e: ChangeEvent<HTMLTextAreaElement>) => {
      setText(e.target.value, e);
      track();
    },
    [setText, track],
  );

  const pick = useCallback(
    (value: string, key?: 'Enter' | 'Tab') => {
      if (!query) return;
      const item = items.find((one) => trigger.value(one) === value);
      const written = trigger.insert(text, query, caret, value);
      const isOpenEnded =
        key === 'Tab' &&
        item !== undefined &&
        !!trigger.goesOn?.(item) &&
        written.caret === written.text.length;
      const next = isOpenEnded
        ? { text: written.text.trimEnd(), caret: written.text.trimEnd().length }
        : written;
      setText(next.text);
      setSeen(next);
      if (item !== undefined) onPicked?.(item);
      if (key === 'Enter' && query.start === 0 && onRun) {
        onRun();
        return;
      }
      // Put the caret after the value once React has written the text.
      requestAnimationFrame(() => {
        const el = field.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(next.caret, next.caret);
      });
    },
    [trigger, query, text, caret, items, setText, onPicked, onRun, field],
  );

  const closeList = useCallback(() => {
    if (query) setMemory((was) => close(was, query));
  }, [query]);

  /** Run first in the field's keydown; true when the menu took the key. */
  const onKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
      const does = suggestionKey(e, { open, active, count: items.length });
      if (!does) return false;
      const isTyped = !!query && trigger.isWhole?.(items[active]!, query.query);
      if (e.key === 'Enter' && isTyped) return false;
      e.preventDefault();
      if (does === 'close') closeList();
      else if ('move' in does) setActive(does.move);
      else pick(trigger.value(items[does.pick]!), e.key === 'Tab' ? 'Tab' : 'Enter');
      return true;
    },
    [open, items, active, query, setActive, pick, trigger, closeList],
  );

  return {
    open,
    items,
    active,
    setActive,
    /** A press on a row, which writes it. */
    pick: (value: string) => pick(value),
    close: closeList,
    onChange,
    /** The field's `onSelect`: a caret moved by keys or the pointer. */
    onSelect: track,
    onKeyDown,
  };
}
