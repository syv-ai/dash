import * as React from 'react';
import { ChevronRight } from 'lucide-react';
import { Collapsible as CollapsiblePrimitive } from 'radix-ui';
import { cn } from '@renderer/lib';

/**
 * Everything that folds (a band in a view, a card's header, a form's optional
 * fields, a sidebar list), on Radix Collapsible: `open`/`onOpenChange` or
 * `defaultOpen`, the trigger's `aria-expanded`, and `aria-controls` naming the
 * content while open. `asChild` makes the caller's element the root.
 */
export const Collapsible = CollapsiblePrimitive.Root;

/** The fold's button (`asChild` for a row of the caller's). The
 *  `DisclosureChevron` inside it turns with its `data-state`. */
export function CollapsibleTrigger({
  className,
  ...props
}: React.ComponentProps<typeof CollapsiblePrimitive.Trigger>) {
  return <CollapsiblePrimitive.Trigger className={cn('group/disclosure', className)} {...props} />;
}

/**
 * What folds away, height-animated by `.collapse-grid` (`index.css`:
 * `duration-calm`, `ease-settle`, none under reduced motion). It stays
 * mounted while shut, so a fold keeps its fields' text and its lists' state,
 * but hidden once folded: out of the Tab order and the accessibility tree.
 * The grid is a wrapper keyed on the content's `data-state`, not the content
 * itself: Radix zeroes the content's transition while it measures, which
 * would make the fold jump. `className` styles the content, which clips: put
 * padding on a child inside it, so it folds to nothing.
 */
export function CollapsibleContent({
  className,
  ...props
}: Omit<React.ComponentProps<typeof CollapsiblePrimitive.Content>, 'forceMount'>) {
  return (
    <div className="collapse-grid">
      <CollapsiblePrimitive.Content forceMount className={className} {...props} />
    </div>
  );
}

/**
 * The chevron of everything that folds: right when shut, turned down when
 * open, in step with `.collapse-grid` (`duration-calm`, `ease-settle`; none
 * under reduced motion). It follows the `CollapsibleTrigger` it sits in.
 */
export function DisclosureChevron({ className }: { className?: string }) {
  return (
    <ChevronRight
      size={14}
      strokeWidth={1.8}
      aria-hidden
      className={cn(
        'shrink-0 text-icon transition-transform duration-calm ease-settle group-data-[state=open]/disclosure:rotate-90 motion-reduce:transition-none',
        className,
      )}
    />
  );
}
