import * as React from 'react';
import { cn } from '@renderer/lib';
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  menuItem,
  menuLabel,
} from '@renderer/ui/primitives';

export interface Suggestion {
  value: string;
  label: React.ReactNode;
  /** A leading mark (an Avatar). */
  leading?: React.ReactNode;
}

/**
 * Suggestions under a text field while the person types (an @mention, a
 * completion): a menu-surface list anchored to `children`, which keeps focus.
 * The field owns the keys and the highlighted row (`active`, from
 * `useSuggestionField`); a click picks too. A `Popover`, never focused itself.
 */
export function SuggestionMenu({
  open,
  label,
  items,
  active,
  onPick,
  onActiveChange,
  onClose,
  children,
}: {
  open: boolean;
  /** A small heading over the list ("People on this PR"). */
  label?: string;
  items: readonly Suggestion[];
  active: number;
  onPick: (value: string) => void;
  onActiveChange: (index: number) => void;
  /** A press outside the anchor and the list, or Esc with focus outside the field. */
  onClose: () => void;
  /** The field: it anchors the list. */
  children: React.ReactNode;
}) {
  const id = React.useId();
  const anchor = React.useRef<HTMLDivElement>(null);
  const within = (target: EventTarget | null) =>
    target instanceof Node && !!anchor.current?.contains(target);
  return (
    <Popover open={open && items.length > 0}>
      <PopoverAnchor asChild>
        <div ref={anchor} className="min-w-0">
          {children}
        </div>
      </PopoverAnchor>
      <PopoverContent
        side="bottom"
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
        className="min-w-48 max-w-72 p-1.5"
      >
        {label && <div className={menuLabel}>{label}</div>}
        <div role="listbox" id={id} aria-label={label}>
          {items.map((item, i) => (
            <div
              key={item.value}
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
      </PopoverContent>
    </Popover>
  );
}
