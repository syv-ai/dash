import * as React from 'react';
import { cn } from '@renderer/lib';

/**
 * What a conversation says beside its messages (shadcn's Marker): a note, or
 * what goes on right now (`role="status"`). `separator` parts what is above it
 * from what follows, a line on each side of its words.
 */
export function Marker({
  variant = 'default',
  ...props
}: Omit<React.ComponentProps<'div'>, 'className'> & { variant?: 'default' | 'separator' }) {
  return (
    <div
      data-slot="marker"
      className={cn(
        'type-caption flex min-h-4 w-full items-center gap-2 text-left',
        variant === 'separator' &&
          'before:h-px before:min-w-0 before:flex-1 before:bg-line after:h-px after:min-w-0 after:flex-1 after:bg-line',
      )}
      {...props}
    />
  );
}

/** A marker's words. `isRunning`: what they say still goes on. */
export function MarkerContent({
  isRunning = false,
  ...props
}: Omit<React.ComponentProps<'span'>, 'className'> & { isRunning?: boolean }) {
  return <span className={cn('min-w-0 wrap-anywhere', isRunning && 'shimmer')} {...props} />;
}
