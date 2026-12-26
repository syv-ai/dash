import type { Panel, PanelItem } from '@shared/panel';

export type OptionItem = Extract<PanelItem, { kind: 'option' }>;

export const optionsOf = ({ items }: Panel): OptionItem[] =>
  items.filter((item): item is OptionItem => item.kind === 'option');

/** Lines of one kind in a row: the panel's own words, or what it quotes (a command, a diff). */
export interface Passage {
  quoted: boolean;
  text: string;
}

/** An item's words, with what it is set to; null for one drawn as something else. */
function wordsOf(item: PanelItem): string | null {
  switch (item.kind) {
    case 'text':
    case 'quote':
      return item.text;
    case 'slider':
      return [item.label, item.value].filter(Boolean).join(': ');
    case 'row':
      return `${item.label}: ${item.state}`;
    case 'choice':
      return item.options.map(({ label }) => label).join('  ');
    case 'more':
      return `${item.count} more ${item.where}`;
    default:
      return null;
  }
}

/** What an answerable panel says, but for its options. */
export function passagesOf({ items }: Panel): Passage[] {
  const passages: Passage[] = [];
  for (const item of items) {
    const text = wordsOf(item);
    if (text === null) continue;
    const quoted = item.kind === 'quote';
    const last = passages.at(-1);
    if (last?.quoted === quoted) last.text += `\n${text}`;
    else passages.push({ quoted, text });
  }
  return passages;
}
