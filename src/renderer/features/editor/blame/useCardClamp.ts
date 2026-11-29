import { useMemo } from 'react';
import { useOnResize } from '@renderer/ui/hooks';
import type { BlameRulerMark } from '../binding/extensions/blame';

/**
 * The blame card's ref: it keeps the card fully visible, its top clamped so
 * it never spills past the editor area's bottom (commits on the last lines
 * of a file). Measured as the card mounts, as it moves to another mark, as
 * the area it sits in changes and as its size changes, before the paint, so
 * the clamp is never seen unapplied.
 */
export function useCardClamp(mark: BlameRulerMark | null, area: HTMLDivElement | null) {
  const placed = useMemo(() => [mark, area], [mark, area]);
  return useOnResize<HTMLDivElement>(
    ({ height }, el) => {
      if (!mark || !area) return;
      const maxTop = area.clientHeight - height - 4;
      el.style.top = `${Math.max(4, Math.min(mark.top, maxTop))}px`;
    },
    { box: 'border', remeasureOn: placed },
  );
}
