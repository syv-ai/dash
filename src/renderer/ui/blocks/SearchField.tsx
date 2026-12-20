import * as React from 'react';
import { flushSync } from 'react-dom';
import { ListFilter, Loader2, Search, X } from 'lucide-react';
import { cn } from '@renderer/lib';
import { Collapsible, CollapsibleContent, Input, Tooltip } from '@renderer/ui/primitives';
import { IconButton } from '@renderer/ui/components';

type FieldInputProps = Omit<React.ComponentProps<'input'>, 'value' | 'onChange' | 'placeholder'> &
  Record<`data-${string}`, string>;

/** A second box under the search, narrowing what it looks through ("Files to include"). */
export interface SearchFilter {
  value: string;
  onChange: (text: string) => void;
  /** What it takes ("Files to include"): its toggle's tooltip and its accessible name. */
  label: string;
  /** An example of what it takes, its placeholder. */
  placeholder: string;
  inputProps?: FieldInputProps;
}

export interface SearchFieldProps {
  value: string;
  onChange: (text: string) => void;
  /** What it searches ("Search files"): its placeholder and its accessible name. */
  placeholder: string;
  /** Unfolded under its view's top row; folded, its `SearchToggle` stands for it. */
  open: boolean;
  /** What the query found ("12 files · 40 lines"), at the row's end and read out as it changes. */
  count?: string;
  /** A search is running beyond what the view filters itself: the icon spins. */
  busy?: boolean;
  /** The input's wiring from the view's keys (`useListSearch`). */
  inputProps?: FieldInputProps;
  /** Keycaps of the chord that focuses it, for its tooltip. */
  shortcut?: readonly string[];
  /** A second box, behind a toggle at the row's end, that stays unfolded while it holds text. */
  filter?: SearchFilter;
}

/**
 * A view's search box, one row under its top row, unfolding from its
 * `SearchToggle`: the field, its icon a spinner while a search runs, a clear
 * button once there is text (pointer only: Escape clears from the keys), and
 * the count at the row's end. Folded, it stays mounted, out of the Tab order.
 * The count is a live region, mounted throughout so a reader hears it change.
 */
export function SearchField({
  value,
  onChange,
  placeholder,
  open,
  count,
  busy = false,
  inputProps,
  shortcut,
  filter,
}: SearchFieldProps) {
  const Icon = busy ? Loader2 : Search;
  const filterFold = useFilterFold(filter, open);
  return (
    <Collapsible open={open}>
      <CollapsibleContent>
        <div className="flex h-9 items-center gap-2 px-2.5">
          <div className="relative flex min-w-0 flex-1 items-center">
            <Icon
              size={14}
              strokeWidth={1.8}
              aria-hidden
              className={cn(
                'pointer-events-none absolute left-2.5 text-icon',
                busy && 'animate-spin',
              )}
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
            {value !== '' && <ClearButton title="Clear search" onClear={() => onChange('')} />}
          </div>
          <span aria-live="polite" aria-atomic className="type-caption shrink-0 tabular-nums">
            {count}
          </span>
          {filter && (
            <IconButton
              ref={filterFold.toggleRef}
              size="sm"
              title={filter.label}
              pressed={filterFold.open}
              onClick={filterFold.onToggle}
            >
              <ListFilter size={14} strokeWidth={1.8} />
            </IconButton>
          )}
        </div>
        {filter && (
          <Collapsible open={filterFold.open}>
            <CollapsibleContent>
              <div className="flex h-9 items-center px-2.5">
                <div className="relative flex min-w-0 flex-1 items-center">
                  <Input
                    {...filter.inputProps}
                    ref={filterFold.inputRef}
                    trailing={filter.value !== ''}
                    value={filter.value}
                    onChange={(e) => filter.onChange(e.target.value)}
                    onKeyDown={filterFold.onKeyDown}
                    placeholder={filter.placeholder}
                    aria-label={filter.label}
                    spellCheck={false}
                  />
                  {filter.value !== '' && (
                    <ClearButton
                      title={`Clear ${filter.label.toLowerCase()}`}
                      onClear={() => filter.onChange('')}
                    />
                  )}
                </div>
              </div>
            </CollapsibleContent>
          </Collapsible>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}

function ClearButton({ title, onClear }: { title: string; onClear: () => void }) {
  return (
    <IconButton
      size="sm"
      title={title}
      tabIndex={-1}
      className="absolute right-0.5"
      onClick={onClear}
    >
      <X size={14} strokeWidth={1.8} />
    </IconButton>
  );
}

/**
 * The filter's fold: unfolded by its toggle, and focused as it opens; open
 * while it holds text, folded with the search. The toggle folds it and
 * clears it; Escape in it clears it, and on an empty box folds it, back to
 * the toggle.
 */
function useFilterFold(filter: SearchFilter | undefined, searchOpen: boolean) {
  const [unfolded, setUnfolded] = React.useState(false);
  // Folded with the search, so the search unfolds alone next time; adjusted
  // during render, React's pattern for state that follows a prop.
  if (!searchOpen && unfolded) setUnfolded(false);
  const value = filter?.value ?? '';
  const open = unfolded || value !== '';
  const inputRef = React.useRef<HTMLInputElement>(null);
  const toggleRef = React.useRef<HTMLButtonElement>(null);
  const onToggle = () => {
    if (open) {
      filter?.onChange('');
      setUnfolded(false);
      return;
    }
    // Committed first: folded, the box is `visibility: hidden` and takes no focus.
    flushSync(() => setUnfolded(true));
    inputRef.current?.focus();
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Escape' || e.nativeEvent.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    if (value !== '') return filter?.onChange('');
    setUnfolded(false);
    toggleRef.current?.focus();
  };
  return { open, inputRef, toggleRef, onToggle, onKeyDown };
}
