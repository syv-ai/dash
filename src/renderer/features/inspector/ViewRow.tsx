import { useState, type ReactNode } from 'react';
import { cn } from '@renderer/lib';
import { folderStripBand } from '@renderer/ui/blocks';
import { useOnResize } from '@renderer/ui/hooks';
import { viewRowEndFits } from './viewRowFit';

/**
 * The task sidebar's view row, 1px over the sheet's top edge like the editor's tab strip:
 * the view tabs, the band between, then `end` (Details), which gives way where the row is
 * narrower than the tabs at their least and it (`viewRowEndFits`); the sidebar is kept wide
 * enough for both (`viewRowMinPx`).
 */
export function ViewRow({
  tabs,
  tabsMinPx,
  end,
}: {
  tabs: ReactNode;
  /** The tabs' least width, as `ViewTabs` reports it. */
  tabsMinPx: number | undefined;
  end: ReactNode;
}) {
  // Before measuring: `end` shows. A row not rendered (the collapsed
  // sidebar) measures 0; the last real width stands.
  const [rowPx, setRowPx] = useState<number>();
  const rowRef = useOnResize<HTMLDivElement>((_, el) => {
    if (el.clientWidth > 0) setRowPx(el.clientWidth);
  });
  const endShown = rowPx === undefined || viewRowEndFits(rowPx, tabsMinPx ?? 0);

  return (
    <div ref={rowRef} className="relative z-10 -mb-px flex h-9 shrink-0 items-center gap-0.5 pr-1">
      {tabs}
      <div className={cn('min-w-0 flex-auto px-1', folderStripBand)} />
      {endShown && end}
    </div>
  );
}
