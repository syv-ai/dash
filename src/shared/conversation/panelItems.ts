import type { Panel, PanelItem } from './panel';

export type OptionItem = Extract<PanelItem, { kind: 'option' }>;

const isOption = (item: PanelItem): item is OptionItem => item.kind === 'option';

export const optionsOf = ({ items }: Pick<Panel, 'items'>): OptionItem[] => items.filter(isOption);

/** An item's words, with what it is set to; null for one drawn as something else. */
export function wordsOf(item: PanelItem): string | null {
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

/**
 * A panel's items around its options: what comes before them, the list with any
 * words between two of them, and what comes after. A search is the list's too,
 * and what stands under one that found nothing comes after it.
 */
export function aroundOptions({ items }: Pick<Panel, 'items'>): {
  before: PanelItem[];
  list: PanelItem[];
  after: PanelItem[];
} {
  const first = items.findIndex(isOption);
  if (first < 0) {
    const search = items.findIndex(({ kind }) => kind === 'search');
    const end = search < 0 ? items.length : search;
    return { before: items.slice(0, end), list: [], after: items.slice(end) };
  }
  const end = items.length - [...items].reverse().findIndex(isOption);
  return { before: items.slice(0, first), list: items.slice(first, end), after: items.slice(end) };
}
