import * as React from 'react';
import { cn } from '@renderer/lib';

/** A key or shortcut hint (⌘K). */
export function Kbd({ className, ...props }: React.ComponentProps<'kbd'>) {
  return (
    <kbd
      className={cn(
        'inline-flex h-4.5 min-w-4.5 items-center justify-center gap-0.5 rounded-sm bg-hover px-1.5 font-sans text-xs font-medium text-ink-2',
        className,
      )}
      {...props}
    />
  );
}

/** A shortcut as its keycaps in a row, in order: `['⌘', 'W']` (`getBindingKeys` gives them). */
export function Keys({ keys, className }: { keys: readonly string[]; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-0.5', className)}>
      {keys.map((key, i) => (
        <Kbd key={i}>{key}</Kbd>
      ))}
    </span>
  );
}
