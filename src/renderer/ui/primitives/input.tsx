import * as React from 'react';
import { cn } from '@renderer/lib';
import { fieldBase } from './styles';

/** Single-line text field. `mono` for code (an env var, a path to a binary).
 *  `embedded` for a field inside a control that draws its own surface (the
 *  terminal's find bar). `trailing`: room at its end for a small button laid
 *  over it (`PathInput`'s picker); `leading`: room at its start for an icon
 *  laid over it (`SearchField`'s). */
export function Input({
  className,
  type = 'text',
  mono = false,
  embedded = false,
  trailing = false,
  leading = false,
  ...props
}: React.ComponentProps<'input'> & {
  mono?: boolean;
  embedded?: boolean;
  trailing?: boolean;
  leading?: boolean;
}) {
  return (
    <input
      type={type}
      className={cn(
        fieldBase,
        'h-7.5',
        mono && 'font-mono',
        trailing && 'pr-9',
        leading && 'pl-7.5',
        embedded &&
          'bg-transparent px-1 hover:bg-transparent focus-visible:bg-transparent focus-visible:ring-0',
        // A number field is typed into; the native spinners don't fit the look.
        type === 'number' &&
          'tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none',
        className,
      )}
      {...props}
    />
  );
}
