import * as React from 'react';
import { ChevronUp } from 'lucide-react';
import { cn } from '@renderer/lib';
import { Button } from '@renderer/ui/primitives';

/** A drawer folded to a bar that fills its slot; the whole bar is the button. */
export function DrawerBar({
  icon,
  label,
  status,
  live,
  onExpand,
  className,
}: {
  icon?: React.ReactNode;
  label: string;
  status?: React.ReactNode;
  /** A service runs in it: a steady `state-done` dot, as a running port's. */
  live?: boolean;
  onExpand: () => void;
  /** Layout and edges only. */
  className?: string;
}) {
  return (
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
      {live && <span className="size-1.5 shrink-0 rounded-full bg-state-done" />}
      <ChevronUp size={14} strokeWidth={1.8} className="ml-auto text-icon" />
    </Button>
  );
}
