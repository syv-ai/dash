import * as React from 'react';
import { ChevronUp } from 'lucide-react';
import { cn } from '@renderer/lib';
import { Button, Tooltip } from '@renderer/ui/primitives';

/** A drawer folded to a bar that fills its slot; the whole bar is the button. */
export function DrawerBar({
  icon,
  label,
  status,
  live,
  onExpand,
  shortcut,
  className,
}: {
  icon?: React.ReactNode;
  label: string;
  status?: React.ReactNode;
  /** A service runs in it: a steady `state-idle` dot, as a running port's. */
  live?: boolean;
  onExpand: () => void;
  /** Keycaps of the chord that expands it (`useChordKeys`), in its tooltip. */
  shortcut?: readonly string[];
  /** Layout and edges only. */
  className?: string;
}) {
  return (
    // Wrapped either way, so a rebinding that adds or drops the chord never remounts the bar.
    <Tooltip content={shortcut && { title: 'Expand', shortcut }}>
      <Button
        variant="bare"
        onClick={onExpand}
        className={cn(
          'type-heading flex size-full items-center gap-2 px-3 text-ink-2 transition-colors duration-quick ease-settle hover:bg-hover hover:text-ink [&_svg]:shrink-0',
          className,
        )}
      >
        {icon}
        <span className="truncate">{label}</span>
        {status && <span className="type-caption tabular-nums">{status}</span>}
        {live && <span className="size-1.5 shrink-0 rounded-full bg-state-idle" />}
        <ChevronUp size={14} strokeWidth={1.8} className="ml-auto text-icon" />
      </Button>
    </Tooltip>
  );
}
