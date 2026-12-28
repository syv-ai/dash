import type { ReactNode } from 'react';
import { dateTime, timeOfDay } from '@shared/time';
import { cn } from '@renderer/lib';
import { Message, Tooltip } from '@renderer/ui/primitives';
import { MessageMenu } from './MessageMenu';

/** What someone said, its time beside it (`conversation-time`). */
export function Said({
  by,
  at,
  taskId,
  text,
  isFramed,
  children,
}: {
  by: 'you' | 'claude';
  /** When, or null for no time beside it. */
  at: number | null;
  taskId: string;
  /** As it was written: what its menu copies and quotes. */
  text: string;
  /** What it holds has an edge of its own. */
  isFramed?: boolean;
  children: ReactNode;
}) {
  return (
    <MessageMenu taskId={taskId} text={text}>
      <Message align={by === 'you' ? 'end' : 'start'} isFramed={isFramed}>
        {at !== null && (
          <Tooltip content={dateTime(at)}>
            <time
              dateTime={new Date(at).toISOString()}
              className={cn(
                'type-caption conversation-time tabular-nums',
                // On its first line's baseline, inside the bubble for yours.
                by === 'you' ? 'top-3' : 'top-1',
              )}
            >
              {timeOfDay(at)}
            </time>
          </Tooltip>
        )}
        {children}
      </Message>
    </MessageMenu>
  );
}
