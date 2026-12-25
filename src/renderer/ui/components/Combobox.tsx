import { errorText } from '@renderer/lib';
import * as React from 'react';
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
  ErrorText,
  Tooltip,
} from '@renderer/ui/primitives';

interface ComboboxProps<T> {
  /** The items matching a query (`''`: the recent ones); rejects with the reason a search failed. */
  search: (query: string) => Promise<T[]>;
  /** Each search that failed, for the caller to report: the list only shows its reason. */
  onError: (error: unknown) => void;
  value: T[];
  onValueChange: (items: T[]) => void;
  getKey: (item: T) => string | number;
  /** A picked item's badge ("#12"). */
  getLabel: (item: T) => string;
  renderItem: (item: T) => React.ReactNode;
  placeholder: string;
  /** The field's accessible name ("GitHub issues"). */
  label: string;
}

/** How long typing rests before its search goes out. */
const SEARCH_DELAY_MS = 400;

/**
 * Several picks from a search (issues, work items), the picks as badges above
 * the field. Enter takes a row only once the person has made one active (an
 * arrow, or the answer to what they typed); otherwise it is the form's, as in
 * any field. A pick ticks or unticks a row and leaves the list open. The field
 * keeps the focus throughout; Esc closes the list, not the dialog around it.
 * On cmdk's `Command`, its filtering off: the search filters.
 */
export function Combobox<T>({
  search,
  onError,
  value,
  onValueChange,
  getKey,
  getLabel,
  renderItem,
  placeholder,
  label,
}: ComboboxProps<T>) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [results, setResults] = React.useState<T[]>([]);
  // The query `results` answer: while it isn't the field's, the rows are stale.
  const [resultsFor, setResultsFor] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  // A failed search (an ADO sign-in, a timeout) says why, not "No results".
  const [error, setError] = React.useState<string | null>(null);
  // The row the keys are on (cmdk's value: the item's key as text).
  const [active, setActive] = React.useState('');
  // The person made the active row theirs (an arrow, or the answer to their
  // query landed): only then is Enter the list's. Not the recent list's first
  // row on open.
  const [engaged, setEngaged] = React.useState(false);
  const anchorRef = React.useRef<HTMLDivElement>(null);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = React.useRef(0);

  React.useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  /** Searches for `q` after `delay`; only the latest search's answer lands,
   *  its first row active, so Enter ticks the best match of a `typed` query. */
  function run(q: string, delay: number, typed: boolean) {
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
            setResultsFor(q);
            setActive(items[0] === undefined ? '' : String(getKey(items[0])));
            setError(null);
            if (typed && q.trim()) setEngaged(true);
          },
          (err: unknown) => {
            onError(err);
            if (!mine()) return;
            setResults([]);
            setResultsFor(q);
            setError(errorText(err));
          },
        )
        .finally(() => {
          if (mine()) setLoading(false);
        });
    }, delay);
  }

  function openList() {
    setOpen(true);
    if (results.length === 0 && !loading) run(query, 0, false);
  }

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (!next) setEngaged(false);
  }

  /** Enter ticks the active row: the person chose it, and it answers the field's query. */
  const enterTakesRow = open && engaged && results.length > 0;
  const rowsCurrent = resultsFor === query;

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
            <Tooltip key={getKey(item)} content="Remove">
              <BadgeButton
                size="sm"
                aria-label={`Remove ${getLabel(item)}`}
                onClick={() => toggle(item)}
                className="text-ink-2"
              >
                {getLabel(item)}
                <X size={14} strokeWidth={1.8} />
              </BadgeButton>
            </Tooltip>
          ))}
        </div>
      )}

      {/* The root takes the field's keys to the list; visible overflow keeps
          the field's focus ring. The list floats in a portal, so it never
          stretches or clips the dialog body it sits in. */}
      <Command
        label={label}
        shouldFilter={false}
        value={active}
        onValueChange={setActive}
        className="overflow-visible"
      >
        <Popover open={open} onOpenChange={onOpenChange}>
          <PopoverAnchor asChild>
            <div ref={anchorRef}>
              <CommandInput
                field
                loading={loading}
                expanded={open}
                value={query}
                onValueChange={(q) => {
                  setQuery(q);
                  setEngaged(false);
                  run(q, SEARCH_DELAY_MS, true);
                  setOpen(true);
                }}
                onFocus={openList}
                onClick={openList}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !enterTakesRow) {
                    // Not the list's: past cmdk (which takes every Enter) to the form.
                    e.stopPropagation();
                  } else if (e.key === 'Enter' && !rowsCurrent) {
                    // A chosen row of a list that no longer answers the query:
                    // nothing, until the answer lands.
                    e.preventDefault();
                    e.stopPropagation();
                  } else if (e.key === 'Home' || e.key === 'End') {
                    // They move the caret, as in any field: past cmdk, which takes them.
                    e.stopPropagation();
                  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    setEngaged(true);
                    // Closed, an arrow opens the list on its first row.
                    if (!open) {
                      e.stopPropagation();
                      openList();
                    }
                  }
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
                <div className="type-caption flex justify-center px-2.5 py-3">
                  <ErrorText>{error}</ErrorText>
                </div>
              ) : results.length === 0 ? (
                <p className="type-caption py-3 text-center">No results</p>
              ) : (
                results.map((item) => {
                  const key = getKey(item);
                  return (
                    <CommandItem
                      key={key}
                      value={String(key)}
                      entry
                      aria-checked={picked.has(key)}
                      onSelect={() => toggle(item)}
                    >
                      <CheckboxMark checked={picked.has(key)} decorative className="mt-0.5" />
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
