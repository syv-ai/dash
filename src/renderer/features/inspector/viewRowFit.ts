/** The view row's gap between its parts (tabs, middle, end): 2px. */
const GAP_PX = 2;
/** The row's one icon slot, Details: a 24px icon button. */
const ICON_SLOT_PX = 24;
const END_PAD_PX = 4;
/** The view row's end, in px. */
const VIEW_ROW_END_PX = ICON_SLOT_PX + 2 * GAP_PX + END_PAD_PX;
/** The middle's padding (8), which keeps the band's ends clear of the tabs
 *  and the end; it stays though the middle is empty. */
const VIEW_ROW_MIDDLE_PAD_PX = 8;
const LIST_GUTTER_PX = 8;

/** The row's least width with its end: the view tabs at their least (the
 *  corner inset and icons, no counts), the empty middle, and the end. */
const withEndPx = (tabsMinPx: number) => tabsMinPx + VIEW_ROW_MIDDLE_PAD_PX + VIEW_ROW_END_PX;

/** The width the view row needs: the row with its end, and the gutter. So the
 *  end (Details) always fits. */
const viewRowMinPx = (tabsMinPx: number) => withEndPx(tabsMinPx) + LIST_GUTTER_PX;

/** The narrowest the views themselves read at, per mode: normal mode's commit
 *  bar, search boxes and cards; review mode's rows, whose counts and actions
 *  sit beside their text. */
const VIEWS_MIN_PX = { normal: 240, review: 320 };

/** The list column's least width (narrow, the task sidebar's): room for the
 *  view row, the tabs at their least, and for the mode's views. */
export function listLeastPx(tabsMinPx: number, reviewing: boolean): number {
  return Math.max(viewRowMinPx(tabsMinPx), VIEWS_MIN_PX[reviewing ? 'review' : 'normal']);
}

/**
 * Whether the view row's end (Details) fits in `rowPx` beside the tabs at
 * their least (they give way first, flex-shrinking ahead of it).
 */
export function viewRowEndFits(rowPx: number, tabsMinPx: number): boolean {
  // Half a pixel of slack: layout widths are fractional, client widths not.
  return rowPx + 0.5 >= withEndPx(tabsMinPx);
}
