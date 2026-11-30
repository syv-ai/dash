import { useMemo } from 'react';
import { useOnResize } from '@renderer/ui/hooks';
import type { BlameRulerMark } from '../binding/extensions/blame';

/**
 * The card's top beside its mark, clamped so the card never spills past the
 * area's bottom (commits on the last lines of a file), 4px from either edge.
 * @internal Test seam: useCardClamp.test.ts checks the clamp without React.
 */
export function clampedTop(markTop: number, areaHeight: number, cardHeight: number): number {
  return Math.max(4, Math.min(markTop, areaHeight - cardHeight - 4));
}

/**
 * The blame card's ref: it keeps the card fully visible (`clampedTop`).
 * Measured as the card mounts, as it moves to another mark, as the area it
 * sits in changes and as its size changes, before the paint, so the clamp is
 * never seen unapplied.
 */
export function useCardClamp(mark: BlameRulerMark | null, area: HTMLDivElement | null) {
  const placed = useMemo(() => [mark, area], [mark, area]);
  return useOnResize<HTMLDivElement>(
    ({ height }, el) => {
      if (!mark || !area) return;
      el.style.top = `${clampedTop(mark.top, area.clientHeight, height)}px`;
    },
    { box: 'border', remeasureOn: placed },
  );
}
