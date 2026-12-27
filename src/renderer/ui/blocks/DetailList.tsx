import * as React from 'react';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  DisclosureChevron,
  Tooltip,
} from '@renderer/ui/primitives';
import { useTruncated } from '@renderer/ui/hooks';
import { cn } from '@renderer/lib';
import { CopyButton } from './CopyButton';
import { StackClear, StackedHeading } from './SectionStack';

/**
 * A titled block of a details view; the action wraps under a long title,
 * which never truncates. `collapsible` makes it a band instead: the app's one
 * drawer inside a view, the heading on the `hover` fill, an overlay
 * that reads on any surface. Keep its open state with `useSectionOpen`.
 * Banded sections stack 4px apart, so two folded bands never fuse. Rows sit
 * in one `minmax(0, 1fr)` column, never an `auto` one, so a truncating row
 * ellipsizes at the pane's edge instead of widening it.
 */
export function DetailSection({
  title,
  summary,
  closedHint,
  action,
  collapsible = false,
  defaultOpen = true,
  open: openProp,
  onOpenChange,
  stackIndex,
  children,
}: {
  title: React.ReactNode;
  /** Beside the title, quieter ("· 3 comments"); omitted when empty. */
  summary?: string | null;
  /** Collapsible only: shown after the title while the section is folded
   *  (an aggregate the rows would otherwise say). */
  closedHint?: React.ReactNode;
  /** A small control at the label's end ("Edit"). */
  action?: React.ReactNode;
  collapsible?: boolean;
  /** Collapsible only: open on first render (uncontrolled). */
  defaultOpen?: boolean;
  /** Collapsible only: controlled open state, with `onOpenChange`. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Collapsible, with `open` controlled: its place among the sections of a
   *  `StackList`, whose headings stay in reach at its edges. */
  stackIndex?: number;
  children: React.ReactNode;
}) {
  if (!collapsible) {
    return (
      <section className="grid grid-cols-1 gap-1.5 px-3 pt-5 pb-2">
        <div className="flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1">
          <h3 className="type-heading min-w-0 flex-1">
            {title}
            <Summary text={summary} />
          </h3>
          {action}
        </div>
        {children}
      </section>
    );
  }
  const band = (onPress?: (e: React.MouseEvent<HTMLButtonElement>) => void, away = false) => (
    <div className="flex min-h-9 flex-wrap items-center gap-x-2 bg-hover pr-3">
      <h3 className="type-heading flex min-w-0 flex-1 self-stretch">
        <CollapsibleTrigger
          onClick={onPress}
          // Away from its section it folds nothing, so it has no such state to tell.
          {...(away && { 'aria-expanded': undefined })}
          className="flex min-h-9 min-w-0 flex-1 items-center gap-2 py-1.5 pl-3 text-left"
        >
          <DisclosureChevron />
          <span>
            {away && <span className="sr-only">Go to </span>}
            {title}
            <Summary text={summary} />
          </span>
          {closedHint && (
            <span className="contents group-data-[state=open]/disclosure:hidden">{closedHint}</span>
          )}
        </CollapsibleTrigger>
      </h3>
      {action}
    </div>
  );
  const content = (
    <CollapsibleContent>
      {/* The padding sits inside the clipped content, which folds to nothing. */}
      <div className="grid grid-cols-1 gap-1.5 px-3 py-2.5">{children}</div>
    </CollapsibleContent>
  );
  return (
    <Collapsible asChild open={openProp} defaultOpen={defaultOpen} onOpenChange={onOpenChange}>
      {stackIndex !== undefined ? (
        <section className="stack-section">
          <StackedHeading
            index={stackIndex}
            open={openProp ?? false}
            onOpen={() => onOpenChange?.(true)}
          >
            {band}
          </StackedHeading>
          <StackClear above={stackIndex + 1}>{content}</StackClear>
        </section>
      ) : (
        <section className="not-first:mt-1">
          {band()}
          {content}
        </section>
      )}
    </Collapsible>
  );
}

function Summary({ text }: { text?: string | null }) {
  return text ? <span className="type-caption tabular-nums"> · {text}</span> : null;
}

/** Key/value rows. `numeric`: the values are figures, set flush right so they
 *  line up with a list of sizes under them (the system health popover). */
export function DetailList({
  numeric = false,
  children,
}: {
  numeric?: boolean;
  children: React.ReactNode;
}) {
  return (
    <dl
      data-numeric={numeric || undefined}
      className={cn(
        'group/details grid grid-cols-detail gap-x-3 gap-y-0.5 text-sm',
        numeric && 'tabular-nums',
      )}
    >
      {children}
    </dl>
  );
}

export function DetailItem({
  label,
  title,
  text,
  copy,
  mono = false,
  trailing,
  children,
}: {
  label: React.ReactNode;
  /** More about the value than it shows (the exact count behind a rounded
   *  one), on hover. Without it, a text value cut off shows in full; a link
   *  names its target in its own tooltip. */
  title?: string;
  /** The value's words, shown in full while it is cut off, where `children`
   *  is more than a plain string (an icon beside it). */
  text?: string;
  /** Text to put on the clipboard from a copy button beside the value
   *  (`CopyButton`). */
  copy?: string;
  /** The value is code (command text): set in the code font. */
  mono?: boolean;
  /** A mark after the value (a caution chip), never truncated. */
  trailing?: React.ReactNode;
  children: React.ReactNode;
}) {
  const words = typeof children === 'string' ? children : (text ?? '');
  const [valueRef, cut] = useTruncated<HTMLSpanElement>(words);
  return (
    <>
      <dt className="type-label flex min-h-6 items-center wrap-anywhere">{label}</dt>
      <dd className="group/detail flex min-h-6 min-w-0 items-center gap-1 text-ink group-data-[numeric]/details:justify-end">
        <Tooltip content={title ?? (cut ? words : null)}>
          <span ref={valueRef} className={cn('min-w-0 truncate-control', mono && 'font-mono')}>
            {children}
          </span>
        </Tooltip>
        {trailing}
        {copy && <RevealedCopy text={copy} />}
      </dd>
    </>
  );
}

/** `CopyButton`, shown on the row's hover (and while it says Copied). */
function RevealedCopy({ text }: { text: string }) {
  return (
    <span className="shrink-0 opacity-0 transition-opacity group-hover/detail:opacity-100 focus-within:opacity-100 has-data-copied:opacity-100">
      <CopyButton text={text} />
    </span>
  );
}
