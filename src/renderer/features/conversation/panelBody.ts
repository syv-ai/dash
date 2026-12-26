import type { Panel, PanelItem } from '@shared/panel';

export type OptionItem = Extract<PanelItem, { kind: 'option' }>;

export const optionsOf = ({ items }: Panel): OptionItem[] =>
  items.filter((item): item is OptionItem => item.kind === 'option');

/** Lines of one kind in a row: the panel's own words, or what it quotes (a command, a diff). */
export interface Passage {
  quoted: boolean;
  text: string;
}

/** What an answerable panel says, but for its options. */
export function passagesOf({ items }: Panel): Passage[] {
  const passages: Passage[] = [];
  for (const item of items) {
    if (item.kind !== 'text' && item.kind !== 'quote') continue;
    const quoted = item.kind === 'quote';
    const last = passages.at(-1);
    if (last?.quoted === quoted) last.text += `\n${item.text}`;
    else passages.push({ quoted, text: item.text });
  }
  return passages;
}
