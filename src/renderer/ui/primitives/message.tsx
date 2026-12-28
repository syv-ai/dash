import * as React from 'react';
import { cn } from '@renderer/lib';

/** One turn of a conversation (shadcn's Message): the person's at the `end`, Claude's at the `start`. What stands beside its words, such as its time, goes in it too. `isFramed`: what it holds shows by itself how far it goes. */
export function Message({
  align = 'start',
  isFramed = false,
  ...props
}: Omit<React.ComponentProps<'div'>, 'className'> & {
  align?: 'start' | 'end';
  isFramed?: boolean;
}) {
  return (
    <div
      data-slot="message"
      data-align={align}
      className={cn(
        'group/message relative flex w-full min-w-0 flex-col wrap-break-word',
        // Under the pointer a message without a surface of its own shows how far it goes.
        align === 'start' &&
          !isFramed &&
          'before:pointer-events-none before:absolute before:-inset-x-3 before:-inset-y-2 before:-z-10 before:rounded-xl before:bg-hover before:opacity-0 before:transition-opacity hover:before:opacity-30',
        align === 'start' && 'isolate',
      )}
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
        variant === 'muted'
          ? 'w-fit max-w-4/5 rounded-xl bg-hover px-3 py-2 transition-colors group-hover/message:bg-select/70'
          : 'w-full',
      )}
      {...props}
    />
  );
}
