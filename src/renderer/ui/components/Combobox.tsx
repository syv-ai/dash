import * as React from 'react';
import { useRef, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import {
  BadgeButton,
  CheckboxMark,
  Command,
  CommandInput,
  CommandItem,
  CommandList,
  Popover,
  PopoverAnchor,
  PopoverContent,
} from '@renderer/ui/primitives';

interface ComboboxProps<T> {
  /** The items matching a query (`''`: the recent ones); rejects with the reason a search failed. */
  search: (query: string) => Promise<T[]>;
  value: T[];
  onValueChange: (items: T[]) => void;
  getKey: (item: T) => string | number;
  /** A picked item's badge ("#12"). */
  getLabel: (item: T) => string;
  /** An item's row in the list. */
  renderItem: (item: T) => React.ReactNode;
  placeholder: string;
}

/** How long typing rests before its search goes out. */
const SEARCH_DELAY_MS = 400;

/**
 * Several picks from a search (issues, work items): a field that searches as
 * it is typed in, its list floating under it, and the picks as badges above
 * it, each removed by its ×. Arrows move through the list; Enter or a click
 * ticks or unticks a row and the list stays open. The field keeps the focus
 * throughout; Esc closes the list and nothing above it. On cmdk's `Command`,
 * its filtering off: the search filters.
 */
export function Combobox<T>({
  search,
  value,
  onValueChange,
  getKey,
  getLabel,
  renderItem,
  placeholder,
}: ComboboxProps<T>) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<T[]>([]);
  const [loading, setLoading] = useState(false);
  // A failed search (an ADO sign-in, a timeout) says why, not "No results".
  const [error, setError] = useState<string | null>(null);
  // The row the keys are on (cmdk's value: the item's key as text).
  const [active, setActive] = useState('');
  const anchorRef = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(0);

  /** Searches for `q` after `delay`; only the latest search's answer lands,
   *  its first row active, so Enter ticks the best match. */
  function run(q: string, delay: number) {
    if (timer.current) clearTimeout(timer.current);
    setLoading(true);
    const id = ++latest.current;
    const mine = () => id === latest.current;
    timer.current = setTimeout(() => {
      search(q)
        .then(
          (items) => {
            if (!mine()) return;
            setResults(items);
            setActive(items[0] === undefined ? '' : String(getKey(items[0])));
            setError(null);
          },
          (err: unknown) => {
            if (mine()) setError(err instanceof Error ? err.message : String(err));
          },
        )
        .finally(() => {
          if (mine()) setLoading(false);
        });
    }, delay);
  }

  /** Opens the list, searching at once when it has nothing to show yet. */
  function openList() {
    setOpen(true);
    if (results.length === 0 && !loading) run(query, 0);
  }

  const picked = new Set(value.map(getKey));
  function toggle(item: T) {
    const key = getKey(item);
    onValueChange(picked.has(key) ? value.filter((v) => getKey(v) !== key) : [...value, item]);
  }

  return (
    <div className="grid gap-2">
      {value.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {value.map((item) => (
            <BadgeButton
              key={getKey(item)}
              size="sm"
              title="Remove"
              onClick={() => toggle(item)}
              className="text-ink-2 hover:bg-state-fail/12 hover:text-state-fail"
            >
              {getLabel(item)}
              <X size={14} strokeWidth={1.8} />
            </BadgeButton>
          ))}
        </div>
      )}

      {/* The root takes the field's keys to the list; visible overflow keeps
          the field's focus ring. The list floats in a portal, so it never
          stretches or clips the dialog body it sits in. */}
      <Command
        shouldFilter={false}
        value={active}
        onValueChange={setActive}
        className="overflow-visible"
      >
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverAnchor asChild>
            <div ref={anchorRef}>
              <CommandInput
                field
                loading={loading}
                value={query}
                onValueChange={(q) => {
                  setQuery(q);
                  run(q, SEARCH_DELAY_MS);
                  setOpen(true);
                }}
                onFocus={openList}
                onKeyDown={(e) => {
                  // Home and End move the caret, and with the list closed Enter
                  // submits the form, as in any field: past cmdk, which takes them.
                  if (e.key === 'Home' || e.key === 'End' || (!open && e.key === 'Enter'))
                    e.stopPropagation();
                  else if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) openList();
                }}
                placeholder={placeholder}
              />
            </div>
          </PopoverAnchor>
          <PopoverContent
            sideOffset={4}
            className="w-(--radix-popper-anchor-width)"
            // The field keeps the focus: opening, and pressing a row.
            onOpenAutoFocus={(e) => e.preventDefault()}
            onMouseDown={(e) => e.preventDefault()}
            // A press on the field isn't "outside".
            onInteractOutside={(e) => {
              if (anchorRef.current?.contains(e.target as Node)) e.preventDefault();
            }}
          >
            <CommandList>
              {loading && results.length === 0 ? (
                <p className="type-caption flex items-center justify-center gap-2 py-3">
                  <Loader2 size={14} strokeWidth={1.8} className="animate-spin text-icon" />
                  Searching…
                </p>
              ) : error && results.length === 0 ? (
                <p className="type-caption px-2.5 py-3 text-center break-words text-state-fail">
                  {error}
                </p>
              ) : results.length === 0 ? (
                <p className="type-caption py-3 text-center">No results</p>
              ) : (
                results.map((item) => {
                  const key = getKey(item);
                  return (
                    <CommandItem key={key} value={String(key)} entry onSelect={() => toggle(item)}>
                      <CheckboxMark checked={picked.has(key)} className="mt-0.5" />
                      <div className="min-w-0 flex-1">{renderItem(item)}</div>
                    </CommandItem>
                  );
                })
              )}
            </CommandList>
          </PopoverContent>
        </Popover>
      </Command>
    </div>
  );
}
