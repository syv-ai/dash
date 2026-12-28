import * as React from 'react';
import { Select as SelectPrimitive } from 'radix-ui';
import { ChevronDown, Check, Info, type LucideIcon } from 'lucide-react';
import { cn } from '@renderer/lib';
import { focusRing, menuItem, menuSurface, radixMenuItemStates } from './styles';
import { Button } from './button';
import { Tooltip } from './tooltip';
import { useLayerContent } from './layer';

export interface SelectOption<T extends string> {
  value: T;
  label: string;
  /** Shown before the label, in the list and the trigger, unless `renderOption` draws the option. */
  icon?: LucideIcon;
  /** Sets the label in this font, to preview it (a terminal font picker). */
  fontFamily?: string;
  /** Shown but not pickable; `disabledReason` says why, behind an ⓘ. */
  disabled?: boolean;
  disabledReason?: string;
}

/** An option's label: after its icon when it has one, in its own font when it previews one. */
function OptionLabel<T extends string>({ option }: { option: SelectOption<T> }) {
  const text = option.fontFamily ? (
    <span style={{ fontFamily: option.fontFamily }}>{option.label}</span>
  ) : (
    <>{option.label}</>
  );
  if (!option.icon) return text;
  const Icon = option.icon;
  return (
    <span className="inline-flex min-w-0 items-center gap-2 align-middle">
      <Icon size={14} strokeWidth={1.8} className="shrink-0 text-icon" />
      <span className="truncate">{text}</span>
    </span>
  );
}

interface SelectProps<T extends string> {
  /** The trigger's. */
  ref?: React.Ref<HTMLButtonElement>;
  value: T;
  /** The value is one from elsewhere, not set here: it shows quieter, and a pick of it is a change too. */
  inherited?: boolean;
  /** A pick of the value it holds is told too: it can call off a change that is still to come. */
  tellsRepick?: boolean;
  onValueChange: (value: T) => void;
  options: SelectOption<T>[];
  renderOption?: (option: SelectOption<T>) => React.ReactNode;
  placeholder?: string;
  className?: string;
  contentClassName?: string;
  /** The trigger's, for a `Label` that names it (`Field`). */
  id?: string;
  'aria-label'?: string;
}

/**
 * Pick one of a few options, on Radix Select. Radix refuses an empty-string item value
 * (the agent picker's None is one), so it sees each option by its index.
 * The list is a layer whose opener is the trigger, so a confirm a pick asks
 * for (a restart) gives the focus back to the trigger, not to the gone row.
 */
export function Select<T extends string>({
  ref,
  value,
  inherited = false,
  tellsRepick = false,
  onValueChange,
  options,
  renderOption,
  placeholder,
  className,
  contentClassName,
  id,
  'aria-label': ariaLabel,
}: SelectProps<T>) {
  const index = options.findIndex((o) => o.value === value);
  const selected = options[index];
  // Radix reports no pick of the value it holds, so for one it holds none, and the tick is drawn here.
  const isHeldBack = inherited || tellsRepick;
  const render = renderOption ?? ((o: SelectOption<T>) => <OptionLabel option={o} />);
  const trigger = React.useRef<HTMLButtonElement>(null);
  React.useImperativeHandle(ref, () => trigger.current!, []);
  const layer = useLayerContent(undefined, trigger);

  return (
    <SelectPrimitive.Root
      value={index < 0 || isHeldBack ? '' : String(index)}
      onValueChange={(i) => {
        const picked = optionAt(options, i);
        if (picked) onValueChange(picked.value);
      }}
    >
      <SelectPrimitive.Trigger ref={trigger} asChild onKeyDown={noTypeaheadWhileClosed}>
        <SelectTrigger
          id={id}
          aria-label={ariaLabel}
          className={cn(inherited && 'text-ink-2', className)}
        >
          <span className="truncate text-left">
            {selected ? render(selected) : (placeholder ?? ' ')}
          </span>
        </SelectTrigger>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          onFocus={isHeldBack ? startOnCurrent : undefined}
          position="popper"
          align="start"
          sideOffset={4}
          className={cn(
            menuSurface,
            'max-h-80 min-w-(--radix-select-trigger-width)',
            contentClassName,
          )}
          {...layer}
        >
          <SelectPrimitive.Viewport className="scrollbar-thin-hover">
            {options.map((opt, i) => (
              <SelectPrimitive.Item
                key={opt.value}
                value={String(i)}
                textValue={opt.label}
                disabled={opt.disabled}
                className={cn(menuItem, radixMenuItemStates, 'justify-between')}
                {...(isHeldBack && i === index && { 'aria-selected': true })}
              >
                <SelectPrimitive.ItemText asChild>
                  <span className="truncate text-left">{render(opt)}</span>
                </SelectPrimitive.ItemText>
                {/* The disabled row takes no pointer; its ⓘ does. */}
                {opt.disabled && opt.disabledReason && (
                  <Tooltip content={opt.disabledReason} side="right" delay={150}>
                    <span
                      role="img"
                      tabIndex={0}
                      aria-label="Why it is off"
                      className={cn(
                        'pointer-events-auto inline-flex shrink-0 cursor-help rounded-full text-icon transition-colors hover:text-ink',
                        focusRing,
                      )}
                    >
                      <Info size={14} strokeWidth={1.8} aria-hidden />
                    </span>
                  </Tooltip>
                )}
                {isHeldBack && i === index && <Check size={14} strokeWidth={1.8} aria-hidden />}
                <SelectPrimitive.ItemIndicator>
                  <Check size={14} strokeWidth={1.8} />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}

/** As the list takes the focus, puts it on the current row: holding no value, Radix starts on the first. */
function startOnCurrent({ currentTarget: list, relatedTarget }: React.FocusEvent<HTMLElement>) {
  if (list.contains(relatedTarget)) return;
  const row = list.querySelector<HTMLElement>('[role=option][aria-selected=true]');
  row?.scrollIntoView({ block: 'nearest' });
  row?.focus({ preventScroll: true });
}

/**
 * The option Radix's value names, by index. Radix also sends `''` (a form
 * reset, its hidden native select's change), which names none.
 */
export function optionAt<T extends string>(
  options: SelectOption<T>[],
  value: string,
): SelectOption<T> | undefined {
  return value === '' ? undefined : options[Number(value)];
}

/**
 * Radix picks an option per letter typed on the closed trigger, and each pick
 * is a change the caller acts on (a sound plays, a restart is asked). A
 * prevented key skips Radix's handler; Space still opens, and the open list
 * keeps its own typeahead.
 */
function noTypeaheadWhileClosed(event: React.KeyboardEvent) {
  const printable = event.key.length === 1 && event.key !== ' ';
  if (printable && !event.ctrlKey && !event.altKey && !event.metaKey) event.preventDefault();
}

/** The select's field. On its own it is the trigger of a richer picker (a
 *  searchable branch list in a Popover); pass it as the Radix trigger's child. */
export function SelectTrigger({ className, children, ...props }: React.ComponentProps<'button'>) {
  return (
    <Button
      variant="bare"
      className={cn(
        'group/select flex h-7.5 w-full items-center justify-between gap-2 rounded-md bg-hover px-2.5 text-sm text-ink transition-colors hover:bg-select disabled:pointer-events-none disabled:opacity-40 aria-expanded:bg-select',
        className,
      )}
      {...props}
    >
      {children}
      <ChevronDown
        size={14}
        strokeWidth={1.8}
        className="shrink-0 text-icon transition-transform duration-calm group-aria-expanded/select:rotate-180"
      />
    </Button>
  );
}
