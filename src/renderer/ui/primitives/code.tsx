import * as React from 'react';
import { cn } from '@renderer/lib';

/** Inline code in running text (a command, a path, an env var): the one
 *  inline-code look, in Markdown and in hand-written copy alike. */
export function Code({ className, ...props }: React.ComponentProps<'code'>) {
  return (
    <code
      className={cn(
        'rounded-sm bg-select px-1 py-px font-mono text-[0.92em] text-code-ink wrap-anywhere',
        className,
      )}
      {...props}
    />
  );
}
