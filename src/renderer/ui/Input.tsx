import * as React from 'react';
import { cn } from '@renderer/lib/cn';
import { fieldBase } from './styles';

/** Single-line text field: hover-tint fill, no border; focus = line ring on
 *  the well. `mono` for code (an env var, a path to a binary). `embedded`:
 *  no fill and no ring, for a field inside a control that draws its own
 *  surface (the terminal's find bar). */
export function Input({
  className,
  type = 'text',
  mono = false,
  embedded = false,
  ...props
}: React.ComponentProps<'input'> & { mono?: boolean; embedded?: boolean }) {
  return (
    <input
      type={type}
      className={cn(
        fieldBase,
        'h-7.5',
        mono && 'font-mono',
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
