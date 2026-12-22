import { storage, type StorageKey } from '@renderer/platform';

/** The view row's room besides the tabs: gutters, gaps, create and find
 *  (create's room holds in both views, so the least width doesn't change). */
const VIEW_ROW_REST_PX = 16 + 6 + 48;

/** The sidebar's least width (px) whatever its view row needs: room for a
 *  task's name, marks and context percent before it snaps to the rail. */
export const LEFT_SIDEBAR_MIN_PX = 240;

/** The sidebar's least width (px) once its view tabs measure `tabsPx`: the
 *  tabs' labels in full and create and find beside them, never under its
 *  floor. Narrower, the sidebar goes to its rail. */
export function leftSidebarMinPx(tabsPx: number): number {
  return Math.max(LEFT_SIDEBAR_MIN_PX, tabsPx + VIEW_ROW_REST_PX);
}

/** The sidebar's share of the window (%) before anyone has set one. */
export const LEFT_SIDEBAR_DEFAULT_PCT = 18;

const WIDTH: StorageKey<number | null> = {
  name: 'dash:sidebar-width',
  decode: (raw) => {
    const pct = raw === null ? NaN : Number(raw);
    return pct > 0 && pct < 100 ? pct : null;
  },
  encode: String,
};

/** The sidebar's kept share of the window (%), or null before the first. */
export const loadSidebarWidth = (): number | null => storage.get(WIDTH);

export const saveSidebarWidth = (pct: number): void => storage.set(WIDTH, pct);
