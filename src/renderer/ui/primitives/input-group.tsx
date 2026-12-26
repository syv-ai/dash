import * as React from 'react';
import { Button } from './button';
import { Tooltip } from './tooltip';

/** A field and what belongs to it on one surface (shadcn's Input Group, which its Prompt Input is made of). */
export function InputGroup(props: Omit<React.ComponentProps<'div'>, 'className' | 'role'>) {
  return (
    <div
      data-slot="input-group"
      role="group"
      className="flex min-h-0 w-full min-w-0 flex-col rounded-xl border border-line bg-raised"
      {...props}
    />
  );
}

/** The group's buttons and facts, under the field. */
export function InputGroupAddon(props: Omit<React.ComponentProps<'div'>, 'className' | 'role'>) {
  return (
    <div role="group" className="flex w-full shrink-0 items-center gap-1 px-2 pb-2" {...props} />
  );
}

/** The field's own room in the group. */
export function InputGroupField({ children }: { children: React.ReactNode }) {
  return <div className="min-w-0 px-3 py-2.5">{children}</div>;
}

/** The group's one filled button, at its end (Prompt Input's): Send, or Stop in its place. `title` names it. */
export function InputGroupSend({
  title,
  ...props
}: Omit<React.ComponentProps<'button'>, 'className'> & { title: string }) {
  return (
    <Tooltip content={title}>
      <Button size="icon-sm" aria-label={title} className="rounded-full" {...props} />
    </Tooltip>
  );
}
