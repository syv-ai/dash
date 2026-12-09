import * as React from 'react';
import { Tooltip } from '@renderer/ui/primitives';
import { useTruncated } from '@renderer/ui/hooks';

/**
 * A line that ellipsizes at its box's edge and shows `text` in full in a
 * tooltip, only while it is cut off; its parent sets its type role. `children` draws the line when it is more
 * than the bare text (a path's folder dimmed before its name).
 */
export function TruncatedText({ text, children }: { text: string; children?: React.ReactNode }) {
  const [ref, cut] = useTruncated<HTMLSpanElement>(text);
  return (
    <Tooltip content={cut ? text : null}>
      <span ref={ref} className="block min-w-0 truncate">
        {children ?? text}
      </span>
    </Tooltip>
  );
}
