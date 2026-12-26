import * as React from 'react';
import { cn } from '@renderer/lib';

/** One turn of a conversation (shadcn's Message): the person's at the `end`, Claude's at the `start`. What stands beside its words, such as its time, goes in it too. */
export function Message({
  align = 'start',
  ...props
}: Omit<React.ComponentProps<'div'>, 'className'> & { align?: 'start' | 'end' }) {
  return (
    <div
      data-slot="message"
      data-align={align}
      className="group/message relative flex w-full min-w-0 flex-col wrap-break-word"
      {...props}
    />
  );
}

/** The surface a message's words are on (shadcn's Bubble): `muted` for the person's, `ghost`, which is none and as wide as the column, for Claude's. It sets their type. */
export function Bubble({
  variant,
  ...props
}: Omit<React.ComponentProps<'div'>, 'className'> & { variant: 'muted' | 'ghost' }) {
  return (
    <div
      data-slot="bubble"
      data-variant={variant}
      className={cn(
        'type-prose flex min-w-0 flex-col gap-1 group-data-[align=end]/message:self-end',
        variant === 'muted' ? 'w-fit max-w-4/5 rounded-xl bg-hover px-3 py-2' : 'w-full',
      )}
      {...props}
    />
  );
}
