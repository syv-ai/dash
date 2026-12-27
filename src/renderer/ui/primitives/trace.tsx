import * as React from 'react';
import { cn } from '@renderer/lib';
import { Button } from './button';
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
export function TraceIcon({ children }: { children: React.ReactNode }) {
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
export function TraceDescription({ id, children }: { id?: string; children: React.ReactNode }) {
  return (
    <span id={id} className="min-w-0 truncate-control">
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

/**
 * A step that opens, pressed anywhere on its line but a link in its
 * `description`. A link can't be in a button, so the title alone is the button,
 * named by all the line says.
 */
export function TraceCollapsible({
  icon,
  title,
  isRunning,
  description,
  detail,
  children,
}: {
  icon?: React.ReactNode;
  title: React.ReactNode;
  isRunning?: boolean;
  description?: React.ReactNode;
  detail?: React.ReactNode;
  children: React.ReactNode;
}) {
  const id = React.useId();
  const [titleId, descriptionId, detailId] = [`${id}title`, `${id}description`, `${id}detail`];
  return (
    <Collapsible className="group/disclosure min-w-0">
      <div className={cn(line, 'stretch-host rounded-md')}>
        {icon && <TraceIcon>{icon}</TraceIcon>}
        <CollapsibleTrigger asChild>
          <Button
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
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
