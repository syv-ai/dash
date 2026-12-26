import * as React from 'react';
import { cn } from '@renderer/lib';
import { fieldBase } from './styles';

/** Grow with the text between `minRows` (default 1) and `maxRows` (default
 *  unbounded), scrolling past the cap, instead of a fixed, resizable box. */
export interface AutoGrow {
  minRows?: number;
  maxRows?: number;
}

const bare =
  'w-full min-w-0 bg-transparent leading-relaxed text-ink outline-none placeholder:text-ink-3';

const variants = {
  /** A filled field, styled as `Input`. */
  field: cn(fieldBase, 'py-1.5'),
  /** A field for code (a script, command arguments): mono. */
  code: cn(fieldBase, 'py-1.5 font-mono'),
  /** Bare text on its surface (a popover's comment draft): no fill, no ring. */
  bare: cn(bare, 'text-base'),
  /** `bare`, at the size of the conversation it is written into (`type-prose`). */
  prose: cn(bare, 'text-md'),
};

interface TextareaProps extends React.ComponentProps<'textarea'> {
  variant?: keyof typeof variants;
  autoGrow?: AutoGrow;
}

/** `py-1.5`, which a height in lines comes on top of. */
const PADDED = '0.75rem';
const paddingY: Record<keyof typeof variants, string> = {
  field: PADDED,
  code: PADDED,
  bare: '0px',
  prose: '0px',
};

/**
 * Multi-line text field. With `autoGrow`, it fits its text. The browser sizes it
 * (`field-sizing`): measuring it by hand would collapse it for a moment, and
 * what shares its column (a conversation at its end) would lose its scroll.
 */
export function Textarea({
  className,
  variant = 'field',
  autoGrow,
  style,
  ...props
}: TextareaProps) {
  const heightOf = (rows: number) => `calc(${rows}lh + ${paddingY[variant]})`;
  return (
    <textarea
      className={cn(
        'scrollbar-thin-hover',
        variants[variant],
        autoGrow ? 'field-sizing-content resize-none' : 'min-h-16 resize-y',
        className,
      )}
      style={
        autoGrow
          ? {
              minHeight: heightOf(autoGrow.minRows ?? 1),
              maxHeight: autoGrow.maxRows && heightOf(autoGrow.maxRows),
              ...style,
            }
          : style
      }
      {...props}
    />
  );
}
