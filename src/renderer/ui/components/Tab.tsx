import * as React from 'react';
import { X } from 'lucide-react';
import { cn } from '@renderer/lib';
import {
  Button,
  focusRing,
  focusRingInset,
  pillVariants,
  TabsTrigger,
  Tooltip,
  type TooltipContent,
  useTabSelected,
} from '@renderer/ui/primitives';

export type TabProps = Omit<React.ComponentProps<'div'>, 'title'> & {
  /** Its value in the strip's `Tabs`. */
  value: string;
  /** What it is in full (a file's path), on hover. */
  tooltip?: TooltipContent;
  /** Closeable: a × on hover, a middle-click, and Delete (or Backspace, the
   *  Mac's delete key) while it has focus. */
  onClose?: () => void;
  /** The ×'s name, e.g. "Close terminal 2" (the × is the pointer's; the
   *  keyboard closes with Delete). */
  closeLabel?: string;
  /** Keycaps of the chord that closes the shown tab: the ×'s tooltip names
   *  it, beside `closeLabel`. */
  closeShortcut?: readonly string[];
  /** A mark beside the label (a live or dirty dot); the × covers it on hover. */
  indicator?: React.ReactNode;
  /** A copy laid out only to be measured (out of sight): not a tab, never
   *  selected, so it measures as any tab does. */
  measuring?: boolean;
  /** `pill`: `Segmented`'s pill look. A prop, not a shape of its own: a
   *  component can't wrap another component (the ui layers), and a block
   *  can't read the pill's variants to pass them as classes. */
  look?: 'pill';
};

/** Whether a tab shows as the selected one: its strip's value, unless it is a
 *  measuring copy. */
export function useTabActive({ value, measuring }: Pick<TabProps, 'value' | 'measuring'>) {
  return useTabSelected(value) && !measuring;
}

/** A label layer: both share the one grid cell. */
const stacked = 'col-start-1 row-start-1 truncate';

/** Close `tab` from the keyboard: focus goes to its neighbour first (the next
 *  tab, else the previous), so it stays in the strip once `tab` is gone. */
function closeFromKeyboard(tab: HTMLElement, onClose: () => void) {
  const strip = tab.closest('[role=tablist]');
  const all = [...(strip?.querySelectorAll<HTMLElement>('[role=tab]') ?? [])];
  const at = all.indexOf(tab);
  (all[at + 1] ?? all[at - 1])?.focus();
  onClose();
}

/** What every tab shape shares: a `TabsTrigger` of its strip's `Tabs`, the
 *  label with its indicator, and the ways to close. The shapes (`PillTab`,
 *  `FolderTab`) give it a `group/tab` class and their look. */
export function Tab({
  value,
  measuring = false,
  tooltip,
  onClose,
  closeLabel,
  closeShortcut,
  indicator,
  children,
  onAuxClick,
  onKeyDown,
  look,
  className,
  ...props
}: TabProps) {
  const active = useTabActive({ value, measuring });
  const tab = (
    <div
      aria-keyshortcuts={onClose ? 'Delete' : undefined}
      // A tooltip is no description until it opens: a text one says it
      // to assistive tech as well.
      aria-description={typeof tooltip === 'string' ? tooltip : undefined}
      {...props}
      className={cn(
        focusRing,
        // Its strip clips or scrolls: an outset ring would be cut off at its ends.
        focusRingInset,
        look === 'pill' && [
          pillVariants({ size: 'sm', selected: active, indicated: true }),
          'shrink-0 select-none',
        ],
        className,
      )}
      onKeyDown={(e) => {
        onKeyDown?.(e);
        if (onClose && !e.defaultPrevented && (e.key === 'Delete' || e.key === 'Backspace')) {
          e.preventDefault();
          closeFromKeyboard(e.currentTarget, onClose);
        }
      }}
      onAuxClick={(e) => {
        onAuxClick?.(e);
        if (e.button === 1 && onClose) {
          e.preventDefault();
          onClose();
        }
      }}
    >
      {/* The label and its indicator sit together; the × floats in the right
          gutter so it never shifts them. */}
      <span className="flex min-w-0 items-center gap-1.5">
        {/* The selected tab's label is bold. Its bold copy, stacked in the
            same cell and hidden, holds the width either way, so selecting a
            tab never resizes it or moves its neighbours (or the strip's
            indicator and fit, which measure the tabs). */}
        <span className="grid min-w-0 text-sm">
          <span className={cn(stacked, active ? 'font-bold' : 'font-medium')}>{children}</span>
          <span aria-hidden className={cn(stacked, 'invisible font-bold')}>
            {children}
          </span>
        </span>
        {indicator && (
          <span className={cn('flex shrink-0', onClose && 'group-hover/tab:invisible')}>
            {indicator}
          </span>
        )}
      </span>
      {onClose && (
        // The pointer's: no Tab stop, and hidden from assistive tech, which
        // closes the tab with Delete (`aria-keyshortcuts`).
        <Tooltip
          content={closeShortcut && { title: closeLabel ?? 'Close', shortcut: closeShortcut }}
        >
          <Button
            variant="bare"
            tabIndex={-1}
            aria-hidden
            aria-label={closeLabel ?? 'Close'}
            className="absolute top-1/2 right-1 hidden size-3.5 -translate-y-1/2 items-center justify-center rounded-sm text-icon transition-colors group-hover/tab:flex hover:bg-hover hover:text-ink"
            // The tab selects on mousedown: closing it doesn't select it first.
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
          >
            <X size={10} strokeWidth={2} />
          </Button>
        </Tooltip>
      )}
    </div>
  );
  if (measuring) return tab;
  return (
    <Tooltip content={tooltip}>
      <TabsTrigger value={value}>{tab}</TabsTrigger>
    </Tooltip>
  );
}
