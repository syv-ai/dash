import * as React from 'react';
import { CircleAlert } from 'lucide-react';
import { cn } from '@renderer/lib';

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
  const mark = icon ?? (tone === 'fail' ? <CircleAlert size={14} strokeWidth={1.8} /> : null);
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
      <span className="min-w-0 flex-1">{children}</span>
    </p>
  );
}
