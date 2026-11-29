/** The branch lanes' eight colours (`--lane-1`…`--lane-8` in index.css): a
 *  logged colour exception, graph data (docs/styling.md). */
export const LANE_COLORS = Array.from({ length: 8 }, (_, i) => `hsl(var(--lane-${i + 1}))`);

export function getLaneColor(index: number): string {
  return LANE_COLORS[index % LANE_COLORS.length]!;
}
