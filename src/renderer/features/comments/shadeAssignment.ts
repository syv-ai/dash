import type { Shade } from './types';
import type { DiffComment } from '@shared/diffComments';

/** Greedy interval-graph 2-colouring by (startLine, id): the smallest shade unused among
 *  partial-overlap neighbours (same-anchor comments stack instead). A 3+ way overlap
 *  reuses a shade. */
export function assignShades(comments: ReadonlyArray<DiffComment>): Map<string, Shade> {
  const sorted = [...comments].sort(
    (a, b) => a.startLine - b.startLine || a.id.localeCompare(b.id),
  );
  const out = new Map<string, Shade>();
  for (const c of sorted) {
    const used = new Set<Shade>();
    for (const other of sorted) {
      if (other.id === c.id) continue;
      const shade = out.get(other.id);
      if (shade === undefined) continue;
      if (partiallyOverlaps(c, other)) used.add(shade);
    }
    out.set(c.id, used.has(1) ? (used.has(2) ? 1 : 2) : 1);
  }
  return out;
}

function partiallyOverlaps(a: DiffComment, b: DiffComment): boolean {
  if (a.startLine === b.startLine && a.endLine === b.endLine) return false;
  return a.startLine <= b.endLine && b.startLine <= a.endLine;
}
