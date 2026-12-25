import * as React from 'react';
import { CircleAlert, TriangleAlert } from 'lucide-react';
import { cn } from '@renderer/lib';

/** An error's one colour: a `state-fail` CircleAlert at 14px/1.8, set before
 *  the words that say the error (docs/styling.md, Errors). */
export function FailMark({ className }: { /** Layout only. */ className?: string }) {
  return (
    <CircleAlert
      size={14}
      strokeWidth={1.8}
      aria-hidden
      className={cn('shrink-0 text-state-fail', className)}
    />
  );
}

/** A caution's mark: a `warn` TriangleAlert at 14px/1.8, set before the
 *  words of something the person may still go on with (docs/styling.md). */
function WarnMark({ className }: { /** Layout only. */ className?: string }) {
  return (
    <TriangleAlert
      size={14}
      strokeWidth={1.8}
      aria-hidden
      className={cn('shrink-0 text-warn', className)}
    />
  );
}

/** Words after their mark, the mark held to the first line's height and the
 *  words left-aligned even in a centred place, so it stays beside them. A message
 *  from a tool keeps its line breaks: git says a cause and its error on lines of their own. */
function MarkedText({
  mark,
  children,
  className,
}: {
  mark: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span className={cn('flex min-w-0 items-start gap-1.5', className)}>
      <span className="flex h-lh shrink-0 items-center">{mark}</span>
      <span className="min-w-0 text-left break-words whitespace-pre-line">{children}</span>
    </span>
  );
}

/**
 * An error said in words after its `FailMark`. The words take the type and
 * ink of the place they sit in (wrap it in that place's role), never red.
 */
export function ErrorText({
  children,
  className,
}: {
  children: React.ReactNode;
  /** Layout only. */
  className?: string;
}) {
  return (
    <MarkedText mark={<FailMark />} className={className}>
      {children}
    </MarkedText>
  );
}

/** A caution said in the `warn` ink after its `WarnMark`. */
export function CautionText({
  children,
  className,
}: {
  children: React.ReactNode;
  /** Layout only. */
  className?: string;
}) {
  return (
    <MarkedText mark={<WarnMark />} className={cn('text-warn', className)}>
      {children}
    </MarkedText>
  );
}

/** `warn`: a caution that still lets the person go on (the `warn` role,
 *  never agent state), in its tint and with its icon colour; `fail`: an
 *  error, on the neutral surface with only its icon in `state-fail` (a red
 *  CircleAlert unless the caller names another). The text keeps its caption
 *  ink either way. */
export type NoticeTone = 'warn' | 'fail';

const SURFACE: Record<NoticeTone | 'neutral', string> = {
  neutral: 'border-line bg-well',
  warn: 'border-warn/25 bg-warn/8',
  fail: 'border-line bg-well',
};

const ICON: Record<NoticeTone | 'neutral', string> = {
  neutral: 'text-icon',
  warn: 'text-warn',
  fail: 'text-state-fail',
};

/** A quiet note inside a surface, saying why it reads as it does (a checkout
 *  that differs from the PR). Unlike `Banner` it names no mode and has no way out. */
export function Notice({
  icon,
  tone,
  children,
  className,
  ...props
}: Omit<React.ComponentProps<'p'>, 'children'> & {
  /** A lucide icon at 14px/1.8. */
  icon?: React.ReactNode;
  tone?: NoticeTone;
  children: React.ReactNode;
}) {
  const key = tone ?? 'neutral';
  const mark = icon ?? (tone === 'fail' ? <FailMark /> : null);
  return (
    <p
      role="status"
      className={cn(
        'type-caption flex items-start gap-2 rounded-lg border px-2.5 py-1.5 [&_svg]:shrink-0',
        SURFACE[key],
        className,
      )}
      {...props}
    >
      {mark && <span className={cn('flex h-4 shrink-0 items-center', ICON[key])}>{mark}</span>}
      <span className="min-w-0 flex-1 wrap-anywhere whitespace-pre-line">{children}</span>
    </p>
  );
}
