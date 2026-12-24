import * as React from 'react';
import { Check, Loader2 } from 'lucide-react';
import {
  CheckboxMark,
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
  ErrorText,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@renderer/ui/primitives';

export interface PickOption {
  /** Its own among the list's. */
  value: string;
  /** What the search looks in, and the row's text unless `renderOption` draws it. */
  label: string;
}

interface PickListProps<O extends PickOption> {
  /** What is picked ("Labels"): the search field's accessible name. */
  label: string;
  placeholder: string;
  options: readonly O[];
  /** More options are being read. */
  loading?: boolean;
  /** Why the rest of them couldn't be read. */
  error?: string;
  /** The picked options' values. */
  value: readonly string[];
  onValueChange: (value: string[]) => void;
  /** Several at a time, the list staying open; else one, which closes it. */
  multiple?: boolean;
  renderOption?: (option: O) => React.ReactNode;
  /** The control that opens it. */
  children: React.ReactElement;
}

/** By what the row says, in the list's own order: cmdk's fuzzy score would also match its value. */
const holds = (_value: string, search: string, keywords: string[] = []) =>
  keywords.join(' ').toLowerCase().includes(search.trim().toLowerCase()) ? 1 : 0;

/** Picks from a list known whole, in a popover with a search field over it.
 *  `Combobox` is for a list only a search can give. */
export function PickList<O extends PickOption>({
  label,
  placeholder,
  options,
  loading = false,
  error,
  value,
  onValueChange,
  multiple = false,
  renderOption = (option) => <span className="truncate">{option.label}</span>,
  children,
}: PickListProps<O>) {
  const [open, setOpen] = React.useState(false);

  function pick(picked: string) {
    if (!multiple) {
      onValueChange([picked]);
      setOpen(false);
      return;
    }
    onValueChange(value.includes(picked) ? value.filter((v) => v !== picked) : [...value, picked]);
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent className="w-60">
        <Command label={label} filter={holds} defaultValue={multiple ? undefined : value[0]}>
          <CommandInput placeholder={placeholder} />
          <CommandList>
            {!loading && !error && <CommandEmpty>Nothing found</CommandEmpty>}
            {options.map((option) => {
              const picked = value.includes(option.value);
              return (
                <CommandItem
                  key={option.value}
                  value={option.value}
                  keywords={[option.label]}
                  aria-checked={picked}
                  onSelect={() => pick(option.value)}
                >
                  {multiple && <CheckboxMark checked={picked} decorative />}
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    {renderOption(option)}
                  </span>
                  {!multiple && picked && <Check size={14} strokeWidth={1.8} aria-hidden />}
                </CommandItem>
              );
            })}
            {loading && (
              <p className="type-caption flex items-center justify-center gap-2 py-3">
                <Loader2 size={14} strokeWidth={1.8} className="animate-spin text-icon" />
                Loading…
              </p>
            )}
            {error && (
              <div className="type-caption px-3 py-2">
                <ErrorText>{error}</ErrorText>
              </div>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
