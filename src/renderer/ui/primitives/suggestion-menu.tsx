import * as React from 'react';
import { Slot } from 'radix-ui';
import { cn } from '@renderer/lib';
import { Popover, PopoverAnchor, PopoverContent } from './popover';
import { menuItem, menuLabel } from './styles';

export interface Suggestion {
  value: string;
  label: React.ReactNode;
  /** A leading mark (an Avatar). */
  leading?: React.ReactNode;
}

/**
 * Suggestions under a text field while the person types (an @mention, a
 * completion), anchored to `children`, which keeps focus. The field owns the
 * keys and the highlighted row (`active`, from `useSuggestionField`); this
 * owns the listbox and its options, and tells the field about them: it
 * controls the list and its active descendant is the highlighted option, so
 * a screen reader reads that row while focus stays in the text. A textarea
 * keeps its own textbox role (ARIA in HTML allows it no other), which takes
 * `aria-autocomplete`, `aria-haspopup` and `aria-activedescendant`.
 * Radix has no such list (its Popover places it).
 */
export function SuggestionMenu({
  open,
  label,
  items,
  active,
  onPick,
  onActiveChange,
  onClose,
  side = 'bottom',
  size = 'menu',
  children,
}: {
  open: boolean;
  /** A small heading over the list ("People on this PR"). */
  label?: string;
  items: readonly Suggestion[];
  /** The highlighted row; below 0, none is. */
  active: number;
  onPick: (value: string) => void;
  onActiveChange: (index: number) => void;
  /** A press outside the anchor and the list, or Esc with focus outside the field. */
  onClose: () => void;
  /** The side of the field it opens on, where that has the room. */
  side?: 'top' | 'bottom';
  /** `field`: as wide as the field, for rows that say what they are. */
  size?: 'menu' | 'field';
  /** The field, one element that spreads its props (a `Textarea`): it
   *  anchors the list and is named its controller. */
  children: React.ReactElement;
}) {
  const id = React.useId();
  const optionId = (i: number) => `${id}-${i}`;
  const shown = open && items.length > 0;
  // While it fades out it says what it last said.
  const [last, setLast] = React.useState({ items, label });
  if (shown && (last.items !== items || last.label !== label)) setLast({ items, label });
  const says = shown ? { items, label } : last;
  const anchor = React.useRef<HTMLDivElement>(null);
  // Focus stays in the field, so nothing else scrolls to the row the keys moved to.
  React.useEffect(() => {
    if (shown) document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [shown, id, active]);
  const within = (target: EventTarget | null) =>
    target instanceof Node && !!anchor.current?.contains(target);
  return (
    <Popover open={shown}>
      <PopoverAnchor asChild>
        <div ref={anchor} className="min-w-0">
          <Slot.Root
            aria-autocomplete="list"
            aria-haspopup="listbox"
            aria-controls={shown ? id : undefined}
            aria-activedescendant={shown && active >= 0 ? optionId(active) : undefined}
          >
            {children}
          </Slot.Root>
        </div>
      </PopoverAnchor>
      <PopoverContent
        side={side}
        sideOffset={4}
        // The field keeps focus and the keys: nothing in the list takes focus,
        // not even a press on its heading or padding (focus is mousedown's to give).
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        onMouseDown={(e) => e.preventDefault()}
        // A press in the field moves its caret; the list follows the query.
        onPointerDownOutside={(e) => {
          if (!within(e.detail.originalEvent.target)) onClose();
        }}
        // Esc in the field is the field's (useSuggestionField): closing here
        // first, from Radix's document listener, would leave its own Esc to
        // run. Focus anywhere else (it shouldn't be), Esc closes the list and
        // hands focus back, so the next Esc is the field's too.
        onEscapeKeyDown={(e) => {
          if (within(e.target)) return;
          onClose();
          anchor.current?.querySelector<HTMLElement>('textarea, input')?.focus();
        }}
        className={cn(
          'p-1.5 data-[state=closed]:pointer-events-none data-[state=closed]:animate-fade-out',
          size === 'field' ? 'w-(--radix-popover-trigger-width)' : 'min-w-48 max-w-72',
        )}
      >
        {says.label && <div className={menuLabel}>{says.label}</div>}
        <div className="scrollbar-thin-hover max-h-[min(20rem,calc(var(--radix-popover-content-available-height)-3rem))] overflow-y-auto">
          <div role="listbox" id={id} aria-label={says.label}>
            {says.items.map((item, i) => (
              <div
                key={item.value}
                id={optionId(i)}
                role="option"
                aria-selected={i === active}
                // Down, not click: a click would blur the field first.
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  e.preventDefault();
                  onPick(item.value);
                }}
                onPointerMove={() => i !== active && onActiveChange(i)}
                className={cn(menuItem, i === active && 'bg-hover')}
              >
                {item.leading}
                <span className="min-w-0 truncate">{item.label}</span>
              </div>
            ))}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
