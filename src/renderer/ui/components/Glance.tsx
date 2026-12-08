import * as React from 'react';
import { cn, MOTION_MS } from '@renderer/lib';
import { Card, dialogCap } from '@renderer/ui/primitives';
import { usePresence } from '@renderer/ui/hooks';

/**
 * A card over the middle of the window, shown while a key is held (Ctrl+Tab's
 * task switcher). It takes no focus and no pointer and is no layer: focus,
 * Esc and the keys stay with what had them, as the hold is the keyboard's
 * own. It fades in, and out as it closes, then unmounts itself. Its height
 * stops at a dialog's, its rows scrolling inside; a row given
 * `scrollIntoSight` as its ref stays in view.
 */
export function Glance({
  open,
  'aria-label': ariaLabel,
  children,
}: {
  open: boolean;
  'aria-label': string;
  children: React.ReactNode;
}) {
  const mounted = usePresence(open, MOTION_MS.calm);
  if (!mounted) return null;
  return (
    <div
      className={cn(
        'pointer-events-none fixed inset-0 z-50 flex animate-fade-in items-center justify-center transition-opacity duration-calm ease-settle',
        !open && 'opacity-0',
      )}
    >
      <Card
        elevated
        padding="none"
        aria-label={ariaLabel}
        className={cn('flex w-96 flex-col p-1.5', dialogCap)}
      >
        {/* No scrollbar: the card takes no pointer, so one could never be used. */}
        <div className="scrollbar-none min-h-0 overflow-y-auto">{children}</div>
      </Card>
    </div>
  );
}
