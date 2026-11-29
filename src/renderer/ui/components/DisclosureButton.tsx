import * as React from 'react';
import { cn } from '@renderer/lib';
import { CollapsibleTrigger, DisclosureChevron, focusRing } from '@renderer/ui/primitives';

/**
 * The header row that folds a card open and shut (a thread card; a section
 * inside a view is a collapsible `DetailSection`): the trigger alone, inside
 * the caller's `Collapsible`, whose `CollapsibleContent` holds what folds.
 * The shared `DisclosureChevron` before any content, a hover tint. It grows
 * to fill its row; actions beside it sit outside it. Content is top-aligned,
 * the chevron centred on a 28px first line (`h-7`): give the content's first
 * line that height to line up with it.
 */
export function DisclosureButton({
  className,
  children,
  ...props
}: Omit<React.ComponentProps<typeof CollapsibleTrigger>, 'asChild'>) {
  return (
    <CollapsibleTrigger
      className={cn(
        'flex min-w-0 flex-1 items-start gap-2 rounded-md px-1.5 py-0.5 text-left transition-colors hover:bg-hover',
        focusRing,
        className,
      )}
      {...props}
    >
      <span className="flex h-7 shrink-0 items-center">
        <DisclosureChevron />
      </span>
      {children}
    </CollapsibleTrigger>
  );
}
