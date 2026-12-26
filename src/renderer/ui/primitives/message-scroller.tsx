import * as React from 'react';
import { ArrowDown } from 'lucide-react';
import {
  MessageScroller as Primitive,
  useMessageScroller,
  useMessageScrollerScrollable,
} from '@shadcn/react/message-scroller';
import { cn } from '@renderer/lib';
import { Button } from './button';
import { focusRing, focusRingInset } from './styles';
import { Tooltip } from './tooltip';

/**
 * A conversation read from its end, on shadcn's Message Scroller: it opens at its
 * end and follows what is added there until the person scrolls away, and what is
 * added above leaves the lines being read in place. Its children are
 * `MessageScrollerItem`s and nothing else, as the first of them is how it tells
 * that more came above; whatever else stands over them is `above`.
 */
export function MessageScroller({
  label,
  isGrowing,
  above,
  onJump,
  className,
  children,
}: {
  /** The region's name for assistive tech. */
  label: string;
  /** Its end is still being written: a screen reader waits for the whole of it. */
  isGrowing: boolean;
  above?: React.ReactNode;
  /** The jump to the end was pressed: its button is about to go, and the keyboard with it. */
  onJump: () => void;
  /** Of the items' own box. */
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Primitive.Provider autoScroll defaultScrollPosition="end">
      <Primitive.Root className="relative min-h-0 flex-1">
        <Viewport aria-label={label}>
          {above}
          <Primitive.Content aria-busy={isGrowing} className={className}>
            {children}
          </Primitive.Content>
        </Viewport>
        <Tooltip content="Jump to the end">
          <Primitive.Button
            // A smooth scroll would run the whole conversation past.
            behavior="auto"
            onClick={onJump}
            render={
              <Button
                variant="secondary"
                size="icon-sm"
                aria-label="Jump to the end"
                className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-raised shadow-raised transition-opacity duration-calm ease-settle hover:bg-raised data-[active=false]:opacity-0"
              />
            }
          >
            <ArrowDown size={14} strokeWidth={1.8} />
          </Primitive.Button>
        </Tooltip>
      </Primitive.Root>
    </Primitive.Provider>
  );
}

const DOWN = new Set(['ArrowDown', 'End', 'PageDown', ' ']);

/**
 * What scrolls. Any wheel or scroll key lets go of the end, so one that goes on
 * down when there is no further to go (a trackpad's glide, Space on a row's
 * button) takes hold of it again: the next line written would go out of view.
 */
function Viewport(props: Pick<React.ComponentProps<'div'>, 'aria-label' | 'children'>) {
  const { scrollToEnd } = useMessageScroller();
  const isAtEnd = !useMessageScrollerScrollable().end;
  const stay = () => {
    if (isAtEnd) scrollToEnd();
  };
  return (
    <Primitive.Viewport
      className={cn(
        'scrollbar-thin-hover size-full overflow-y-auto data-pending-scroll:invisible',
        focusRing,
        focusRingInset,
      )}
      onWheel={(e) => e.deltaY >= 0 && stay()}
      onKeyDown={(e) => DOWN.has(e.key) && stay()}
      {...props}
    />
  );
}

/**
 * One message, or a row of any other kind. shadcn's leaves one far from view
 * unpainted (`content-visibility`); here it is drawn, as each new one would be a
 * frame at a guessed height, and the end move with it. `messageId` stays the same
 * for as long as the row does.
 */
export function MessageScrollerItem(
  props: Omit<React.ComponentProps<typeof Primitive.Item>, 'scrollAnchor'>,
) {
  return <Primitive.Item {...props} />;
}
