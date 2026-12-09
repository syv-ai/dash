/*
 * Every list's keyboard model, pure: what a key does on a row of any list
 * drawn as one flat list of rows (`ui/Tree`, `useRovingList`): the file
 * trees, History, the PRs, Threads, the left sidebar's projects and tasks.
 * A list maps its own rows onto `TreeNode`s.
 */

/** A row as the keyboard sees it. */
export interface TreeNode {
  key: string;
  /** Its level, 0 at the root. A row outside the levels (a section's
   *  heading) is -1: stepping out never passes it. */
  depth: number;
  /** A branch's state, open or closed; undefined for a leaf. */
  open?: boolean;
  /** A branch that is also somewhere to go (a thread on a line): Space shows
   *  it and Enter opens it, as on a leaf, and only Right and Left fold it. */
  showable?: boolean;
  /** The arrow keys land on it: items do; headings, notes and gaps don't. */
  focusable: boolean;
  /** What type-ahead matches; absent: typing never lands on it. */
  label?: string;
}

/** What a key does on the focused row (an index into the rows): focus
 *  another, open or close a branch, show a row without leaving the list
 *  (Space), or open it and go into it (Enter). Null: not the list's key. */
export type TreeKeyAction =
  | { focus: number }
  | { toggle: number }
  | { show: number }
  | { open: number }
  | null;

/** The keys every list takes, as `treeKey` reads them, for the people learning them. */
export const LIST_KEYS: readonly { keys: readonly string[]; does: string }[] = [
  { keys: ['ArrowUp', 'ArrowDown'], does: 'Move between rows' },
  { keys: ['Home', 'End'], does: 'First or last row' },
  { keys: ['ArrowRight', 'ArrowLeft'], does: 'Open or close a folder, a commit or a thread' },
  { keys: [' '], does: 'Show it without leaving the list' },
  { keys: ['Enter'], does: 'Open it and go into it' },
];

/** Type-ahead, listed beside `LIST_KEYS`: any letter. */
export const TYPE_AHEAD_KEYS = 'A–Z';

/** A pause longer than this starts a new type-ahead search. */
const TYPE_AHEAD_MS = 700;

/** The type-ahead search after `char` typed at `now`: added to the last, or new after a pause. */
export function typeAhead(
  prev: { text: string; at: number },
  char: string,
  now: number,
): { text: string; at: number } {
  const text = now - prev.at > TYPE_AHEAD_MS ? char : prev.text + char;
  return { text, at: now };
}

/** The next focusable row whose label starts with `typed`, wrapping: from the
 *  row itself while a search grows ("re" stays on "README"), past it for one
 *  letter, which a letter pressed again cycles ("rr" is "r" twice). */
function typedRow(rows: readonly TreeNode[], index: number, typed: string): number | null {
  const cycling = [...typed].every((c) => c === typed[0]);
  const text = (cycling ? typed[0]! : typed).toLowerCase();
  const from = cycling ? 1 : 0;
  for (let n = from; n < rows.length + from; n++) {
    const i = (index + n) % rows.length;
    const row = rows[i]!;
    if (row.focusable && row.label?.toLowerCase().startsWith(text)) return i;
  }
  return null;
}

const isBranch = (row: TreeNode | undefined) => row?.open !== undefined;

/** Arrow keys walk the focusable rows, Home and End jump to the ends; Right
 *  opens a branch (then steps in), Left closes it (or steps out to the
 *  branch holding the row). Space and Enter toggle a branch; on a leaf (or a
 *  `showable` branch) Space shows it and Enter opens it. A printable key, with the search it makes
 *  (`typed`, from `typeAhead`), jumps to the row it names. */
export function treeKey(
  rows: readonly TreeNode[],
  index: number,
  key: string,
  typed?: string,
): TreeKeyAction {
  const step = (from: number, dir: 1 | -1) => {
    for (let i = from + dir; i >= 0 && i < rows.length; i += dir) if (rows[i]!.focusable) return i;
    return null;
  };
  const to = (i: number | null) => (i === null ? null : { focus: i });
  const row = rows[index];
  switch (key) {
    case 'ArrowDown':
      return to(step(index, 1));
    case 'ArrowUp':
      return to(step(index, -1));
    case 'Home':
      return to(step(-1, 1));
    case 'End':
      return to(step(rows.length, -1));
    case 'ArrowRight':
      if (!isBranch(row)) return null;
      return row!.open ? to(step(index, 1)) : { toggle: index };
    case 'ArrowLeft': {
      if (!row?.focusable) return null;
      if (row.open) return { toggle: index };
      // The first row above at a shallower level holds it, if it's a branch.
      for (let i = index - 1; i >= 0; i--) {
        const r = rows[i]!;
        if (r.depth >= row.depth) continue;
        return isBranch(r) && r.focusable ? { focus: i } : null;
      }
      return null;
    }
    case ' ':
    case 'Enter':
      if (!row?.focusable) return null;
      if (isBranch(row) && !row.showable) return { toggle: index };
      return key === ' ' ? { show: index } : { open: index };
    default:
      return typed && key.length === 1 && rows.length > 0 ? to(typedRow(rows, index, typed)) : null;
  }
}

/** The one row Tab lands on: the last focused (if still shown), else the
 *  selected one, else the first focusable. */
export function tabStopKey(
  rows: readonly TreeNode[],
  focusKey: string | null,
  selectedIndex: number,
): string | undefined {
  if (focusKey !== null && rows.some((r) => r.key === focusKey)) return focusKey;
  return rows[selectedIndex]?.key ?? rows.find((r) => r.focusable)?.key;
}

/** The focusable row nearest `index` once the row that stood there went:
 *  the first at or after it, else the last before it; -1 when none is. */
export function nearestFocusable(rows: readonly TreeNode[], index: number): number {
  for (let i = Math.max(0, index); i < rows.length; i++) if (rows[i]!.focusable) return i;
  for (let i = Math.min(index, rows.length) - 1; i >= 0; i--) if (rows[i]!.focusable) return i;
  return -1;
}

/** The focusable row of `after` that stood nearest `before[index]` (a row
 *  that went): the first of the rows below it still there, else the last of
 *  those above it; -1 when none is. Rows put in meanwhile don't count. */
export function nearestSurvivor(
  before: readonly TreeNode[],
  index: number,
  after: readonly TreeNode[],
): number {
  const at = new Map<string, number>();
  after.forEach((row, i) => row.focusable && at.set(row.key, i));
  for (let i = index + 1; i < before.length; i++) {
    const found = at.get(before[i]!.key);
    if (found !== undefined) return found;
  }
  for (let i = Math.min(index, before.length) - 1; i >= 0; i--) {
    const found = at.get(before[i]!.key);
    if (found !== undefined) return found;
  }
  return -1;
}
