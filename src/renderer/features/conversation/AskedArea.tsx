import { useId, useRef, type ReactNode } from 'react';
import { cn, plural } from '@renderer/lib';
import { useUnseenLines } from '@renderer/ui/hooks';
import { focusRing, focusRingInset } from '@renderer/ui/primitives';

/**
 * What a prompt asks for: it scrolls as one, and says how much of it is out of
 * sight, so that nobody allows a command by the part that shows.
 */
export function AskedArea({
  label = 'What is asked for',
  children,
}: {
  label?: string;
  children: ReactNode;
}) {
  const area = useRef<HTMLDivElement>(null);
  const note = useId();
  // A low pane has the whole panel scroll.
  const { above, below } = useUnseenLines(area, 'section');
  const said = [
    ...(above ? [`${plural(above, 'line')} above`] : []),
    ...(below ? [`${plural(below, 'more line')} below`] : []),
  ].join(', ');
  return (
    <>
      <div
        ref={area}
        // The arrow keys go through the answers, so the keyboard scrolls it from in it.
        tabIndex={said ? 0 : undefined}
        role="region"
        aria-label={label}
        aria-describedby={said ? note : undefined}
        className={cn('scrollbar-thin-hover conversation-asked', focusRing, focusRingInset)}
      >
        <div className="flex flex-col gap-2 select-text">{children}</div>
      </div>
      {said && (
        <p id={note} className="type-caption -mt-1 shrink-0 tabular-nums">
          {said}
        </p>
      )}
    </>
  );
}
