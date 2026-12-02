import type * as React from 'react';
import { cn } from '@renderer/lib';
import { Card } from '@renderer/ui/primitives';

/**
 * The card that stands in for a pane that can't show what it holds (a
 * session detached, the Claude Code CLI missing): its mark, what happened,
 * why, then the way on (`children`: a command, a button, a note). `warn`
 * tints the mark for a caution the person must act on.
 */
export function PaneCard({
  icon,
  tone,
  title,
  body,
  children,
}: {
  /** A lucide icon at 16px/1.8. */
  icon: React.ReactNode;
  tone?: 'warn';
  title: React.ReactNode;
  body: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <Card className="w-full max-w-100">
      <div className="flex flex-col items-center gap-3 text-center">
        <div
          className={cn(
            'flex size-9 shrink-0 items-center justify-center rounded-lg',
            tone === 'warn' ? 'bg-warn/12 text-warn ring-1 ring-warn/25' : 'bg-hover text-icon',
          )}
        >
          {icon}
        </div>
        <div className="grid gap-1">
          <p className="type-heading">{title}</p>
          <p className="type-body leading-relaxed">{body}</p>
        </div>
        {children}
      </div>
    </Card>
  );
}
