import * as React from 'react';
import { ChevronRight } from 'lucide-react';
import { Collapsible as CollapsiblePrimitive } from 'radix-ui';
import { cn } from '@renderer/lib';
import { focusRing } from './styles';

const OpenContext = React.createContext(false);

/**
 * Everything that folds (a band in a view, a card's header, a form's optional
 * fields, a sidebar list), on Radix Collapsible: `open`/`onOpenChange` or
 * `defaultOpen`, the trigger's `aria-expanded`, and `aria-controls` naming the
 * content while open. `asChild` makes the caller's element the root. It holds
 * the open state itself (controlled or not) so a `lazy` content can read it:
 * Radix keeps its own context private.
 */
export function Collapsible({
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  ...props
}: React.ComponentProps<typeof CollapsiblePrimitive.Root>) {
  const [uncontrolled, setUncontrolled] = React.useState(defaultOpen);
  const open = openProp ?? uncontrolled;
  const handleOpenChange = (next: boolean) => {
    if (openProp === undefined) setUncontrolled(next);
    onOpenChange?.(next);
  };
  return (
    <OpenContext.Provider value={open}>
      <CollapsiblePrimitive.Root open={open} onOpenChange={handleOpenChange} {...props} />
    </OpenContext.Provider>
  );
}

/** The fold's button, with the focus ring and the disclosure group its
 *  `DisclosureChevron` turns with (`data-state`). `asChild` lends the
 *  behaviour to a row of the caller's, which keeps its own look and focus
 *  ring: no classes of the trigger's are merged onto it and it takes no
 *  `className`; a chevron inside it turns with the `Collapsible`, given the
 *  `group/disclosure` there. */
export function CollapsibleTrigger({
  className,
  ...props
}: React.ComponentProps<typeof CollapsiblePrimitive.Trigger> &
  ({ asChild: true; className?: never } | { asChild?: false })) {
  return (
    <CollapsiblePrimitive.Trigger
      className={props.asChild ? undefined : cn('group/disclosure', focusRing, className)}
      {...props}
    />
  );
}

/**
 * What folds away, height-animated by `.collapse-grid` (`index.css`:
 * `duration-calm`, `ease-settle`, none under reduced motion). It stays
 * mounted while shut, so a fold keeps its fields' text and its lists' state,
 * but hidden once folded: out of the Tab order and the accessibility tree.
 * `lazy` holds the children back until the first open, then keeps them, for a
 * fold that starts shut over heavy content (a grid of cards, a thread) and
 * still mustn't lose a half-written reply when it folds again.
 * The grid is a wrapper keyed on the content's `data-state`, not the content
 * itself: Radix zeroes the content's transition while it measures, and with
 * `forceMount` leaves that inline `transition-duration: 0s` on it until the
 * first toggle, so any transition belongs on a child, never on the content
 * (its `visibility` flip in `index.css` is a delay, which that leaves alone).
 * `className` styles the content, which clips: put padding on a child inside
 * it, so it folds to nothing.
 */
export function CollapsibleContent({
  className,
  lazy = false,
  children,
  ...props
}: Omit<React.ComponentProps<typeof CollapsiblePrimitive.Content>, 'forceMount'> & {
  lazy?: boolean;
}) {
  const open = React.useContext(OpenContext);
  // Mounted once opened: adjusted during render, React's pattern for state
  // that follows a prop (react.dev, "Storing information from previous renders").
  const [opened, setOpened] = React.useState(open);
  if (open && !opened) setOpened(true);
  return (
    <div className="collapse-grid">
      <CollapsiblePrimitive.Content forceMount className={className} {...props}>
        {!lazy || opened ? children : null}
      </CollapsiblePrimitive.Content>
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
