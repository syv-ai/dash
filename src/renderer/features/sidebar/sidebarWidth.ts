/** The view row's room besides the tabs: its 8px gutters, the three 2px gaps
 *  (tabs, spacer, create, find) and create and find (24px each; create shows
 *  in the Projects view only, but the room holds in both, so the least width
 *  doesn't change with the view). */
const VIEW_ROW_REST_PX = 16 + 6 + 48;

/** The sidebar's least width (px) whatever its view row needs: room for a
 *  task's name, marks and context percent before it snaps to the rail (T28). */
export const LEFT_SIDEBAR_MIN_PX = 240;

/** The sidebar's least width (px) once its view tabs measure `tabsPx`: the
 *  tabs' labels in full and create and find beside them, never under its
 *  floor. Narrower, the sidebar goes to its rail (T16). */
export function leftSidebarMinPx(tabsPx: number): number {
  return Math.max(LEFT_SIDEBAR_MIN_PX, tabsPx + VIEW_ROW_REST_PX);
}
