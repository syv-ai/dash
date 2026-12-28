import type { Panel, PanelItem } from './panel';

/** What ↑ and ↓ stop at in a panel worked with keys. */
type Stop = Extract<PanelItem, { kind: 'row' | 'field' | 'fieldOption' | 'choice' }>;

/** Names a stop on whatever screen it is by then: its place changes as a list scrolls, or a field opens. */
export interface StopName {
  kind: Stop['kind'];
  /** Of buttons, the one meant. */
  label: string;
  /** Which one, of those that read the same. */
  nth: number;
}

const isStop = (item: PanelItem): item is Stop =>
  ['row', 'field', 'fieldOption', 'choice'].includes(item.kind);

const reads = (stop: Stop, { kind, label }: Omit<StopName, 'nth'>): boolean =>
  stop.kind === kind &&
  (stop.kind === 'choice' ? stop.options.some((o) => o.label === label) : stop.label === label);

const hasKeyboard = (stop: Stop): boolean =>
  stop.kind === 'choice' ? stop.options.some(({ selected }) => selected) : stop.focused;

/** The panel's stops, and which has the keyboard; null where none does (a list's search may). */
export function stopsIn({ items }: Panel): { stops: Stop[]; at: number | null } {
  const stops = items.filter(isStop);
  // A field whose values are open is marked beside the one of them that has the keyboard.
  const at = stops.map(hasKeyboard).lastIndexOf(true);
  return { stops, at: at < 0 ? null : at };
}

/** What `stop` is called among `stops`; of buttons, by the first where none is named. */
export function nameOf(
  stops: readonly Stop[],
  stop: Stop,
  label = stop.kind === 'choice' ? (stop.options[0]?.label ?? '') : stop.label,
): StopName {
  const { kind } = stop;
  const before = stops.slice(0, stops.indexOf(stop));
  return { kind, label, nth: before.filter((s) => reads(s, { kind, label })).length };
}

/** Where the stop of that name is; -1 where there is none. */
export function indexOfStop(stops: readonly Stop[], name: StopName): number {
  const alike = stops.filter((stop) => reads(stop, name));
  const stop = alike[name.nth];
  return stop ? stops.indexOf(stop) : -1;
}
