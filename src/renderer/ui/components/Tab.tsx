import * as React from 'react';
import { X } from 'lucide-react';
import { cn } from '@renderer/lib';
import { TabsTrigger, useTabSelected } from '@renderer/ui/primitives';

export type TabProps = React.ComponentProps<'div'> & {
  /** Its value in the strip's `Tabs`. */
  value: string;
  /** Closeable: a × on hover, and a middle-click closes too. */
  onClose?: () => void;
  /** The ×'s accessible name, e.g. "Close terminal 2". */
  closeLabel?: string;
  /** A mark beside the label (a live or dirty dot); the × covers it on hover. */
  indicator?: React.ReactNode;
  /** A copy laid out only to be measured (out of sight): not a tab, never
   *  selected, so it measures as any tab does. */
  measuring?: boolean;
};

/** Whether a tab shows as the selected one: its strip's value, unless it is a
 *  measuring copy. */
export function useTabActive({ value, measuring }: Pick<TabProps, 'value' | 'measuring'>) {
  return useTabSelected(value) && !measuring;
}

/** A label layer: both share the one grid cell. */
const stacked = 'col-start-1 row-start-1 truncate';

/**
 * What every tab shape shares, unstyled: a `TabsTrigger` of its strip's
 * `Tabs` (the tab role, selection, the keys), middle-click to close, the
 * label with its indicator, and the hover ×. The shapes (`PillTab`,
 * `FolderTab`) give it a `group/tab` class and their look.
 */
export function Tab({
  value,
  measuring = false,
  onClose,
  closeLabel,
  indicator,
  children,
  onAuxClick,
  ...props
}: TabProps) {
  const active = useTabActive({ value, measuring });
  const tab = (
    <div
      {...props}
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
        <button
          type="button"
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
        </button>
      )}
    </div>
  );
  return measuring ? tab : <TabsTrigger value={value}>{tab}</TabsTrigger>;
}
