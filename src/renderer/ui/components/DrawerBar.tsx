import * as React from 'react';
import { ChevronUp } from 'lucide-react';
import { cn } from '@renderer/lib';
import { focusRing } from '@renderer/ui/primitives';

/** What a collapsed drawer signals: `live`, something runs in it (a steady
 *  green dot); `attention`, something in it waits on you (a warn tint and a
 *  red dot that breathes a few times). */
export type DrawerSignal = 'live' | 'attention';

/**
 * A drawer folded to a bar that fills its slot: an optional icon, the
 * drawer's label, its status (`type-caption`), a signal dot, and the chevron
 * that says a click opens it. The whole bar is the button.
 */
export function DrawerBar({
  icon,
  label,
  status,
  signal,
  onExpand,
  className,
}: {
  icon?: React.ReactNode;
  label: string;
  status?: React.ReactNode;
  signal?: DrawerSignal | null;
  onExpand: () => void;
  /** Layout and edges only. */
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onExpand}
      className={cn(
        'type-heading flex size-full items-center gap-2 px-3 text-ink-2 transition-colors duration-quick ease-settle hover:bg-hover hover:text-ink [&_svg]:shrink-0',
        signal === 'attention' && 'bg-warn/12 text-warn hover:bg-warn/20 hover:text-warn',
        focusRing,
        className,
      )}
    >
      {icon}
      <span className="truncate">{label}</span>
      {status && <span className="type-caption tabular-nums">{status}</span>}
      {signal === 'live' && <span className="size-1.5 shrink-0 rounded-full bg-state-done" />}
      {signal === 'attention' && (
        <span className="size-1.5 shrink-0 rounded-full bg-state-fail motion-safe:animate-breathe-few" />
      )}
      <ChevronUp size={14} strokeWidth={1.8} className="ml-auto text-icon" />
    </button>
  );
}
