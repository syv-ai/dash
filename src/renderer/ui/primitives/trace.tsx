import * as React from 'react';
import { ChevronUp } from 'lucide-react';
import { flushSync } from 'react-dom';
import { cn } from '@renderer/lib';
import type { RovingRow } from '@renderer/ui/hooks';
import { Button } from './button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from './dropdown-menu';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  DisclosureChevron,
} from './collapsible';

/*
 * What Claude does, a line for each step (shadcn's Trace). Its lines are as wide
 * as the column, unlike shadcn's, so what stands at their end lines up from one
 * to the next; one that opens shows what it holds beside a rail under it.
 */

const line = 'flex min-h-6 min-w-0 items-center gap-2 text-base text-ink-3';

/** A step there is nothing more to show of. */
export function TraceLine({ children }: { children: React.ReactNode }) {
  return <div className={line}>{children}</div>;
}

/** What kind of step it is, or how it stands. */
function TraceIcon({ children }: { children: React.ReactNode }) {
  return (
    <span className="flex size-3.5 shrink-0 items-center justify-center text-icon">{children}</span>
  );
}

/** What the step is. `isRunning` while it goes on. */
export function TraceTitle({
  id,
  isRunning = false,
  children,
}: {
  id?: string;
  isRunning?: boolean;
  children: React.ReactNode;
}) {
  return (
    <span id={id} className={cn('block truncate text-ink-2', isRunning && 'shimmer')}>
      {children}
    </span>
  );
}

/** What it is about, after its title: it gives way first where the line is short. It may hold a link. */
function TraceDescription({ id, children }: { id?: string; children: React.ReactNode }) {
  return (
    <span id={id} className="min-w-0 truncate-control">
      {children}
    </span>
  );
}

/** Words in what a step holds, as large as its line; `isQuiet` for what is said of it. */
export function TraceText({
  isQuiet = false,
  children,
}: {
  isQuiet?: boolean;
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        'block text-base whitespace-pre-wrap wrap-anywhere',
        isQuiet ? 'text-ink-3' : 'text-ink',
      )}
    >
      {children}
    </span>
  );
}

/** Figures and marks at the line's end, which never give way. */
export function TraceDetail({ id, children }: { id?: string; children: React.ReactNode }) {
  return (
    <span id={id} className="ml-auto flex shrink-0 items-center gap-3 pl-2 tabular-nums">
      {children}
    </span>
  );
}

/** A step to press anywhere on its line, named by all the line says: it does `onPress`, or opens `menu`. It has room at its ends for its highlight. */
export function TraceAction({
  icon,
  title,
  isRunning,
  description,
  detail,
  onPress,
  menu,
  row,
}: {
  icon: React.ReactNode;
  title: React.ReactNode;
  isRunning?: boolean;
  description?: React.ReactNode;
  detail?: React.ReactNode;
  /** A roving list's row (`useRovingList`'s `rowProps`): the keys move between them. */
  row?: RovingRow;
} & ({ onPress: () => void; menu?: never } | { onPress?: never; menu: React.ReactNode })) {
  const id = React.useId();
  const [titleId, descriptionId, detailId] = [`${id}title`, `${id}description`, `${id}detail`];
  const button = (
    <Button
      variant="bare"
      stretched
      aria-labelledby={`${titleId} ${descriptionId} ${detailId}`}
      className={cn('text-left', description ? 'shrink-0' : 'min-w-0')}
      onClick={onPress}
      {...row}
    >
      <TraceTitle id={titleId} isRunning={isRunning}>
        {title}
      </TraceTitle>
    </Button>
  );
  return (
    <div className={cn(line, 'stretch-host rounded-md px-3 py-0.5')}>
      <TraceIcon>{icon}</TraceIcon>
      {menu ? (
        <DropdownMenu>
          {/* Radix opens on ↓ too, which in a list goes to the next row. */}
          <DropdownMenuTrigger
            asChild
            onKeyDown={(e) => e.key === 'ArrowDown' && e.preventDefault()}
          >
            {button}
          </DropdownMenuTrigger>
          <DropdownMenuContent>{menu}</DropdownMenuContent>
        </DropdownMenu>
      ) : (
        button
      )}
      <TraceDescription id={descriptionId}>{description}</TraceDescription>
      <TraceDetail id={detailId}>{detail}</TraceDetail>
    </div>
  );
}

/** What `el` scrolls in. */
function scrollerOf(el: Element): Element | null {
  let at = el.parentElement;
  while (at && !/auto|scroll/.test(getComputedStyle(at).overflowY)) at = at.parentElement;
  return at;
}

const isTopIn = (scroller: Element, el: Element) =>
  el.getBoundingClientRect().top >= scroller.getBoundingClientRect().top;

/**
 * A step that opens, pressed anywhere on its line but a link in its
 * `description`. A link can't be in a button, so the title alone is the button,
 * named by all the line says. What it holds may be long, so it closes from its
 * foot as well.
 */
export function TraceCollapsible({
  icon,
  title,
  isRunning,
  description,
  detail,
  defaultOpen = false,
  onOpenChange,
  children,
}: {
  icon?: React.ReactNode;
  title: React.ReactNode;
  isRunning?: boolean;
  description?: React.ReactNode;
  detail?: React.ReactNode;
  defaultOpen?: boolean;
  onOpenChange?: (isOpen: boolean) => void;
  children: React.ReactNode;
}) {
  const id = React.useId();
  const [open, setIsOpen] = React.useState(defaultOpen);
  const setOpen = (isOpen: boolean) => {
    setIsOpen(isOpen);
    onOpenChange?.(isOpen);
  };
  const root = React.useRef<HTMLDivElement>(null);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const [titleId, descriptionId, detailId] = [`${id}title`, `${id}description`, `${id}detail`];
  const closeFrom = (foot: HTMLElement) => {
    // The foot is about to go, and the keyboard with it.
    trigger.current?.focus({ preventScroll: true });
    const scroller = scrollerOf(foot);
    const line = root.current;
    if (!scroller || !line || isTopIn(scroller, line)) return setOpen(false);
    // Folding what is out of view calmly would run the scroller into its end, where a
    // conversation then stays. So at once, its line where the foot was.
    const at = foot.getBoundingClientRect().top;
    flushSync(() => setOpen(false));
    for (const animation of line.getAnimations({ subtree: true })) animation.finish();
    scroller.scrollTop += line.getBoundingClientRect().top - at;
  };
  return (
    <Collapsible ref={root} open={open} onOpenChange={setOpen} className="group/disclosure min-w-0">
      <div className={cn(line, 'stretch-host rounded-md')}>
        {icon && <TraceIcon>{icon}</TraceIcon>}
        <CollapsibleTrigger asChild>
          <Button
            ref={trigger}
            variant="bare"
            stretched
            aria-labelledby={`${titleId} ${descriptionId} ${detailId}`}
            className={cn('text-left', description === undefined ? 'min-w-0' : 'shrink-0')}
          >
            <TraceTitle id={titleId} isRunning={isRunning}>
              {title}
            </TraceTitle>
          </Button>
        </CollapsibleTrigger>
        <TraceDescription id={descriptionId}>{description}</TraceDescription>
        <TraceDetail id={detailId}>{detail}</TraceDetail>
        <DisclosureChevron />
      </div>
      <CollapsibleContent lazy fades>
        <div className="mt-2 mb-1 ml-1.75 flex min-w-0 flex-col gap-2 border-l border-line pl-4">
          {children}
          <Button
            variant="ghost"
            size="sm"
            aria-describedby={titleId}
            className="-ml-2.5 self-start"
            onClick={(e) => closeFrom(e.currentTarget)}
          >
            <ChevronUp size={14} strokeWidth={1.8} />
            Close
          </Button>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
