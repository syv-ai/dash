/** The branch lanes' five colours (`--lane-1`…`--lane-5` in index.css), a
 *  logged colour exception, graph data (docs/styling.md); lanes past the
 *  fifth take them again. */
export const LANE_COLORS = Array.from({ length: 5 }, (_, i) => `hsl(var(--lane-${i + 1}))`);

export function getLaneColor(index: number): string {
  return LANE_COLORS[index % LANE_COLORS.length]!;
}
