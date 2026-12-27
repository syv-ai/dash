import type { Panel, PanelItem } from '@shared/conversation/panel';

const STOPS = new Set<PanelItem['kind']>(['row', 'field', 'fieldOption', 'choice']);

/** What ↑ and ↓ stop at in a panel worked with keys, and where among them the keyboard is; null where the panel doesn't say. */
export interface Stops {
  items: PanelItem[];
  at: number | null;
}

export function stopsIn({ items }: Panel): Stops {
  const stops = items.filter(({ kind }) => STOPS.has(kind));
  // A field whose values are open is marked beside the one of them that has the keyboard.
  const focused = stops.map((item) => 'focused' in item && item.focused).lastIndexOf(true);
  // Only the buttons at a form's end never say that they have it.
  const last = stops.findIndex(({ kind }) => kind === 'choice');
  const at = focused < 0 ? last : focused;
  return { items: stops, at: at < 0 ? null : at };
}

/** The keys that go to `item` and then press `then`, by their names. */
export function keysTo({ items, at }: Stops, item: PanelItem, then: string): string {
  const by = items.indexOf(item) - (at ?? 0);
  const moves = Array<string>(Math.abs(by)).fill(by < 0 ? '↑' : '↓');
  return [...moves, then].filter(Boolean).join(' ');
}
