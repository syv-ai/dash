/**
 * The paths matching `query`, best first, at most `limit`: a basename that
 * starts with it, then a basename that holds it, then a path that holds it;
 * shorter paths first within each. Case is ignored; an empty query keeps the
 * listing's order.
 */
export function rankFiles(paths: readonly string[], query: string, limit: number): string[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return paths.slice(0, limit);
  const tiers: string[][] = [[], [], []];
  for (const path of paths) {
    const lower = path.toLowerCase();
    const at = lower.indexOf(needle);
    if (at < 0) continue;
    const base = lower.slice(lower.lastIndexOf('/') + 1);
    const inBase = base.indexOf(needle);
    tiers[inBase === 0 ? 0 : inBase > 0 ? 1 : 2]!.push(path);
  }
  const ranked: string[] = [];
  for (const tier of tiers) {
    if (ranked.length >= limit) break;
    // Array.prototype.sort is stable: equal lengths keep the listing's order.
    ranked.push(...tier.sort((a, b) => a.length - b.length).slice(0, limit - ranked.length));
  }
  return ranked;
}
