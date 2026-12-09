/** The attribute that marks the control the arrows stop on in a view zone, holding the line the zone sits after. */
const ZONE_STOP = 'data-zone-stop';

/** Props that make a control in a view zone's overlay a stop for the arrows (`zoneStopKeys`). */
export const zoneStop = (afterLine: number) => ({ [ZONE_STOP]: afterLine });

/** Whether `el` is a view zone's stop. */
export const isZoneStop = (el: Element): boolean => el.hasAttribute(ZONE_STOP);

/** The stops drawn in `area`, as `stopFromLine` takes them: in line order, then down the page. */
export function stopsIn(area: ParentNode): Array<ZoneStop & { el: HTMLElement }> {
  return [...area.querySelectorAll<HTMLElement>(`[${ZONE_STOP}]`)]
    .map((el) => ({
      el,
      afterLine: Number(el.getAttribute(ZONE_STOP)),
      top: el.getBoundingClientRect().top,
    }))
    .sort((a, b) => a.afterLine - b.afterLine || a.top - b.top);
}

/** The file's lines as the editor draws them: how many, and which a fold hides. */
export interface Lines {
  count: number;
  visible(line: number): boolean;
}

/** Something the arrows stop on in a view zone: the zone sits after `afterLine` (0: above the first). */
export interface ZoneStop {
  afterLine: number;
}

/** Where an arrow from a bubble goes: another bubble, or a code line (`how` the cursor gets there). */
export type StopStep =
  | { to: 'stop'; index: number }
  | { to: 'line'; line: number; how: 'stay' | 'step' | 'place' }
  | null;

/** The first line from `line` going `dir` that the editor draws; null past either end. */
function drawnFrom(line: number, dir: 1 | -1, lines: Lines): number | null {
  for (let at = line; at >= 1 && at <= lines.count; at += dir) if (lines.visible(at)) return at;
  return null;
}

/**
 * The gap a code line's arrow crosses: the zones drawn between `line` and the
 * line the arrow would move to, by the line they sit after. Monaco draws a
 * zone only while the line under it is drawn, so below a fold only the zones
 * after its last line show, and one inside it never does.
 */
function gapFrom(line: number, dir: 1 | -1, lines: Lines): number {
  if (dir === -1) return line - 1;
  return (drawnFrom(line + 1, 1, lines) ?? lines.count + 1) - 1;
}

/**
 * The bubble an arrow from code `line` lands on, as an index into `stops`
 * (in line order, and down the page within one gap), or -1 for none: the one
 * nearest the line, of those in the gap the arrow crosses.
 */
export function stopFromLine(
  stops: readonly ZoneStop[],
  line: number,
  dir: 1 | -1,
  lines: Lines,
): number {
  const gap = gapFrom(line, dir, lines);
  const first = stops.findIndex((s) => s.afterLine === gap);
  if (dir === 1 || first < 0) return first;
  let last = first;
  while (stops[last + 1]?.afterLine === gap) last++;
  return last;
}

/**
 * Where an arrow from `stops[index]` goes: the next bubble of its gap that
 * way, else the code line that way. The cursor stays where it is when it is
 * that line (`stay`), takes the editor's own step when it is the line on the
 * other side, which keeps its column (`step`), and is put there otherwise
 * (`place`). Null with no line that way.
 */
export function stepFromStop(
  stops: readonly ZoneStop[],
  index: number,
  dir: 1 | -1,
  cursorLine: number,
  lines: Lines,
): StopStep {
  const gap = stops[index]!.afterLine;
  if (stops[index + dir]?.afterLine === gap) return { to: 'stop', index: index + dir };
  const line = dir === 1 ? (gap < lines.count ? gap + 1 : null) : drawnFrom(gap, -1, lines);
  if (line === null) return null;
  if (cursorLine === line) return { to: 'line', line, how: 'stay' };
  return { to: 'line', line, how: gapFrom(cursorLine, dir, lines) === gap ? 'step' : 'place' };
}
