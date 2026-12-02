import type * as React from 'react';
import { CircleAlert } from 'lucide-react';
import { cn } from '@renderer/lib';

/**
 * An error said in words, its only colour a `state-fail` CircleAlert before
 * it. The words take the type and ink of the place they sit in (wrap it in
 * that place's role), never red.
 */
export function ErrorText({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span className={cn('flex min-w-0 items-start gap-1.5', className)}>
      <span className="flex h-lh shrink-0 items-center text-state-fail">
        <CircleAlert size={14} strokeWidth={1.8} />
      </span>
      <span className="min-w-0 break-words">{children}</span>
    </span>
  );
}
