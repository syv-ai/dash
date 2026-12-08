import type { PaneId, PaneKind } from './paneKinds';

/** A shown pane and where it is on the page. */
export interface PaneBox {
  id: PaneId;
  kind: PaneKind;
  rect: { left: number; top: number; right: number; bottom: number };
}

export type Direction = 'left' | 'right' | 'up' | 'down';

/** Panes that adjoin can share a pixel or two of their edges once rounded. */
const SLACK_PX = 2;

/** The walk's order by kind; the app sidebar is not in it (Ctrl+Tab and the palette reach tasks). */
const WALK_RANK: Readonly<Partial<Record<PaneKind, number>>> = {
  agentTerminal: 0,
  editor: 1,
  sidebarList: 2,
  details: 3,
  shellDrawer: 4,
};

type Rect = PaneBox['rect'];

/** How far `to` lies past `from`'s edge towards `dir`; null when it doesn't lie that way. */
function gap(from: Rect, to: Rect, dir: Direction): number | null {
  const d =
    dir === 'right'
      ? to.left - from.right
      : dir === 'left'
        ? from.left - to.right
        : dir === 'down'
          ? to.top - from.bottom
          : from.top - to.bottom;
  return d >= -SLACK_PX ? Math.max(d, 0) : null;
}

/** How much of `from`'s edge facing `dir` the two share. */
function overlap(from: Rect, to: Rect, dir: Direction): number {
  return dir === 'left' || dir === 'right'
    ? Math.min(from.bottom, to.bottom) - Math.max(from.top, to.top)
    : Math.min(from.right, to.right) - Math.max(from.left, to.left);
}

function centreDistance(a: Rect, b: Rect): number {
  return Math.hypot(
    (a.left + a.right - b.left - b.right) / 2,
    (a.top + a.bottom - b.top - b.bottom) / 2,
  );
}

/**
 * The pane towards `dir` from `from`: the nearest that lies that way and
 * shares some of the edge, the one sharing more when two are as near; with
 * none sharing it, the nearest that way by centre. Geometry rather than a
 * table of neighbours, so it holds in every layout (narrow, expanded, split,
 * folded) without knowing them.
 */
export function paneInDirection(
  boxes: readonly PaneBox[],
  from: PaneId,
  dir: Direction,
): PaneId | null {
  const origin = boxes.find((b) => b.id === from)?.rect;
  if (!origin) return null;
  const ahead = boxes.flatMap((b) => {
    const d = b.id === from ? null : gap(origin, b.rect, dir);
    return d === null
      ? []
      : [{ id: b.id, rect: b.rect, gap: d, shared: overlap(origin, b.rect, dir) }];
  });
  const sharing = ahead
    .filter((b) => b.shared > 0)
    .sort((a, b) => a.gap - b.gap || b.shared - a.shared);
  if (sharing[0]) return sharing[0].id;
  const nearest = ahead.sort(
    (a, b) => centreDistance(origin, a.rect) - centreDistance(origin, b.rect),
  );
  return nearest[0]?.id ?? null;
}

/** The task's shown panes in walk order: the agent, the editor groups left to right, the list or details, the drawer. */
export function walkOrder(boxes: readonly PaneBox[]): PaneId[] {
  return boxes
    .filter((b) => WALK_RANK[b.kind] !== undefined)
    .sort((a, b) => WALK_RANK[a.kind]! - WALK_RANK[b.kind]! || a.rect.left - b.rect.left)
    .map((b) => b.id);
}
