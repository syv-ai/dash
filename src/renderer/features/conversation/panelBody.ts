import { hintedChords, type Hint, type Panel, type PanelItem } from '@shared/conversation/panel';

export type OptionItem = Extract<PanelItem, { kind: 'option' }>;

const isOption = (item: PanelItem): item is OptionItem => item.kind === 'option';

export const optionsOf = ({ items }: Panel): OptionItem[] => items.filter(isOption);

/** What a line says of one thing: "Status: enabled". */
export interface Fact {
  label: string;
  value: string;
}

/** Lines of one kind in a row: the panel's own words, facts, or what it quotes (a command, a diff). */
export type Passage =
  | { kind: 'text' | 'quote'; text: string }
  | { kind: 'facts'; facts: Fact[] }
  | { kind: 'diff'; lines: string[] };

/** A name of three words at most (a longer one is the start of a sentence), or one plain word (`cwd`). */
const FACT = /^(\p{Lu}[^\s:]*(?: [^\s:]+){0,2}|\p{Ll}+):\s+(\S.*)$/u;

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

function factOn(item: PanelItem | undefined): Fact | null {
  const [, label, value] = (item?.kind === 'text' && FACT.exec(item.text)) || [];
  return label && value ? { label, value } : null;
}

/** What items that aren't options say. One line that looks like a fact may be a sentence; two in a row are facts. */
export function passagesOf(items: readonly PanelItem[]): Passage[] {
  const passages: Passage[] = [];
  const said = items.filter((item) => item.kind === 'diff' || wordsOf(item) !== null);
  for (const [i, item] of said.entries()) {
    if (item.kind === 'diff') {
      passages.push(item);
      continue;
    }
    const last = passages.at(-1);
    const fact = factOn(item);
    if (fact && (factOn(said[i - 1]) || factOn(said[i + 1]))) {
      if (last?.kind === 'facts') last.facts.push(fact);
      else passages.push({ kind: 'facts', facts: [fact] });
      continue;
    }
    const text = wordsOf(item)!;
    const kind = item.kind === 'quote' ? 'quote' : 'text';
    if (last?.kind === kind) last.text += `\n${text}`;
    else passages.push({ kind, text });
  }
  return passages;
}

/**
 * A panel's items around its options: what comes before them, the list with any
 * words between two of them, and what comes after. A search is the list's too,
 * and what stands under one that found nothing comes after it.
 */
export function aroundOptions({ items }: Panel): {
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

/** A panel's keys, but for the arrows that go through tabs: those stand over it. */
export const hintsBesideTabs = (panel: Panel): Hint[] =>
  hintedChords(panel).filter(({ chord }) => panel.tabs.length < 2 || !/[←→]/.test(chord));
