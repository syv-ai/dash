import * as React from 'react';
import { focusRing, ToggleGroup, ToggleGroupItem } from '@renderer/ui/primitives';
import { cn } from '@renderer/lib';

/** One option of `ChoiceCards`. */
interface ChoiceCard<T extends string> {
  value: T;
  title: React.ReactNode;
  /** A quiet line under the title; its room stays without one. */
  detail?: string;
  /** Short lines at the card's end (its figures), at most two. */
  aside?: readonly string[];
}

/**
 * One of a few things that each say more than a name, a card each, on
 * `ToggleGroup`: for a choice the rest of a form hangs on. Two or three to a
 * row and every card one height, whatever it says, so a line that comes late
 * moves nothing. None is chosen while `value` is undefined.
 */
export function ChoiceCards<T extends string>({
  value,
  options,
  onPick,
  'aria-label': label,
}: {
  value: T | undefined;
  options: readonly ChoiceCard<T>[];
  /** The card pressed, the chosen one too: that makes a value shown for the person their own. */
  onPick: (value: T) => void;
  'aria-label': string;
}) {
  const pick = (next: string) => onPick(next as T);
  return (
    <ToggleGroup
      value={value ?? ''}
      onValueChange={pick}
      aria-label={label}
      className={cn(
        'grid gap-2',
        options.length === 2 || options.length === 4 ? 'grid-cols-2' : 'grid-cols-3',
      )}
    >
      {options.map((option) => (
        <ToggleGroupItem
          key={option.value}
          value={option.value}
          // The group says nothing of a press on the one chosen.
          onClick={option.value === value ? () => onPick(option.value) : undefined}
          className={cn(
            'flex h-14 min-w-0 items-center gap-3 rounded-lg border border-line px-3 text-left',
            'transition-colors duration-quick ease-settle hover:bg-hover',
            'data-[state=on]:border-ink-3 data-[state=on]:bg-select',
            focusRing,
          )}
        >
          <span className="min-w-0 flex-1">
            <span className="block type-heading">{option.title}</span>
            <span className="block min-h-4 truncate type-caption">{option.detail}</span>
          </span>
          <span className="shrink-0 text-right">
            {option.aside?.map((line) => (
              <span key={line} className="block type-caption tabular-nums">
                {line}
              </span>
            ))}
          </span>
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
