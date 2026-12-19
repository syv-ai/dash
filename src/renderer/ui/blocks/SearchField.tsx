import * as React from 'react';
import { Loader2, Search, X } from 'lucide-react';
import { cn } from '@renderer/lib';
import { Input, Tooltip } from '@renderer/ui/primitives';
import { IconButton } from '@renderer/ui/components';

export interface SearchFieldProps {
  value: string;
  onChange: (text: string) => void;
  /** What it searches ("Search files"): its placeholder and its accessible name. */
  placeholder: string;
  /** What the query found ("12 files · 40 lines"), at the row's end and read out as it changes. */
  count?: string;
  /** A search is running beyond what the view filters itself: the icon spins. */
  busy?: boolean;
  /** The input's wiring from the view's keys (`useListSearch`). */
  inputProps?: Omit<React.ComponentProps<'input'>, 'value' | 'onChange' | 'placeholder'> &
    Record<`data-${string}`, string>;
  /** Keycaps of the chord that focuses it, for its tooltip. */
  shortcut?: readonly string[];
}

/**
 * A view's search box, one row under its top row: the field, its icon a
 * spinner while a search runs, a clear button once there is text (pointer
 * only: Escape clears from the keys), and the count at the row's end. The
 * count is a live region, mounted throughout so a reader hears it change.
 */
export function SearchField({
  value,
  onChange,
  placeholder,
  count,
  busy = false,
  inputProps,
  shortcut,
}: SearchFieldProps) {
  const Icon = busy ? Loader2 : Search;
  return (
    <div className="flex h-9 shrink-0 items-center gap-2 px-2.5">
      <div className="relative flex min-w-0 flex-1 items-center">
        <Icon
          size={14}
          strokeWidth={1.8}
          aria-hidden
          className={cn('pointer-events-none absolute left-2.5 text-icon', busy && 'animate-spin')}
        />
        <Tooltip content={shortcut ? { title: placeholder, shortcut } : null}>
          <Input
            {...inputProps}
            leading
            trailing={value !== ''}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder}
            aria-label={placeholder}
            spellCheck={false}
          />
        </Tooltip>
        {value !== '' && (
          <IconButton
            size="sm"
            title="Clear search"
            tabIndex={-1}
            className="absolute right-0.5"
            onClick={() => onChange('')}
          >
            <X size={14} strokeWidth={1.8} />
          </IconButton>
        )}
      </div>
      <span aria-live="polite" aria-atomic className="type-caption shrink-0 tabular-nums">
        {count}
      </span>
    </div>
  );
}
