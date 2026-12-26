import * as g from './grammar';
import type { Compose, Frame, Hint, Panel, PanelInput, PanelItem, Screen } from './types';

/** A line of the live region and the row it is on. */
interface Line {
  text: string;
  row: number;
}

function lastIndex(lines: Line[], test: (text: string) => boolean): number {
  for (let i = lines.length - 1; i >= 0; i--) if (test(lines[i]!.text)) return i;
  return -1;
}

const matches = (rules: readonly RegExp[], text: string) => rules.some((rule) => rule.test(text));

/**
 * What the end of the screen shows. It is read from the bottom up, since the
 * transcript above scrolls, may be drawn twice after an attach, and holds text
 * a tool printed. `sessionName` is the name Claude Code writes on a line of its
 * own above or below whatever is open.
 */
export function parseScreen(screen: Screen, sessionName: string | null): Frame {
  const lines = screen.lines
    .map((text, row) => ({ text, row }))
    .filter(({ text }) => text.trim() && text !== ` ${sessionName}`);
  return readCompose(lines) ?? { kind: 'panel', panel: readPanel(lines, screen.cursor.y) };
}

// ── The message box ─────────────────────────────────────────

/** Null when a prompt or panel is open, whatever box is still drawn above it. */
function readCompose(lines: Line[]): Compose | null {
  const at = lastIndex(
    lines,
    (text) => g.COMPOSER.test(text) || g.SHELL_MODE.test(text) || g.MODE.test(text),
  );
  const found = lines[at]?.text;
  if (found === undefined) return null;
  const below = lines.slice(at + 1).map(({ text }) => text);
  if (below.some((text) => matches([...g.ANSWERABLE, ...g.TRANSCRIPT], text))) return null;

  const box = g.COMPOSER.exec(found);
  const shell = g.SHELL_MODE.test(found);
  if (!box && !shell) return null;
  // The box's own announcement ("[plan mode on]") follows it.
  const announced = below.filter((text) => /^\[.+\]$/.test(text));
  const drafted = below.filter((text) => !announced.includes(text));
  const above = lines
    .slice(lastTranscript(lines, at) + 1, at)
    .map(({ text }) => text)
    // In shell mode the box has no mark: the effort line under its heading is a note.
    .concat(shell ? drafted.filter((text) => g.EFFORT.test(text)) : []);
  const known = [g.MODE, g.QUEUED, g.PROMPT_COMING];
  return {
    kind: 'compose',
    draft: shell
      ? drafted.filter((text) => !g.EFFORT.test(text)).join('\n')
      : [box?.[1] ?? '', ...drafted].join('\n'),
    shell,
    mode:
      above
        .map((text) => g.MODE.exec(text)?.[1])
        .filter(Boolean)
        .pop() ?? null,
    busy: above.some((text) => g.BUSY.test(text)),
    queued: above.some((text) => g.QUEUED.test(text)),
    promptComing: above.some((text) => g.PROMPT_COMING.test(text)),
    notes: [...above.filter((text) => !matches(known, text)), ...announced],
  };
}

const lastTranscript = (lines: Line[], before = lines.length) =>
  lastIndex(lines.slice(0, before), (text) => matches(g.TRANSCRIPT, text));

// ── A prompt or panel ───────────────────────────────────────

function readPanel(lines: Line[], cursorRow: number): Panel {
  const head = lastIndex(lines, (text) => matches(g.PROMPT_HEAD, text));
  const region = lines.slice(Math.max(head, lastTranscript(lines) + 1));
  const { body, hints, announced } = splitHints(region);
  const { title, from, tabs, rest } = readHead(body);
  const isForm = body.some(({ text }) => g.FORM_HEAD.test(text));
  const input = readInput(rest, cursorRow);
  const options = optionRows(rest, input);
  const items = rest
    .filter(({ text }) => !isPromptLine(text))
    .map((line) => readItem(line, { cursorRow, isForm, isOption: options.has(line.row), input }));
  const settled = input ?? inputOf(items);
  return {
    fidelity: isAnswerable(settled, options.size, hints) ? 'parsed' : 'plain',
    title,
    from,
    tabs,
    input: settled,
    items,
    hints,
    announced,
    raw: region.map(({ text }) => text),
  };
}

const isPromptLine = (text: string) =>
  g.NUMBER_PROMPT.test(text) || g.CONFIRM_PROMPT.test(text) || g.TEXT_PROMPT.test(text);

/**
 * The hints are the panel's last block of lines; a line that reads like one
 * further up (the shortcuts `/help` lists) is text.
 */
function splitHints(region: Line[]): { body: Line[]; hints: Hint[]; announced: string[] } {
  const last = lastIndex(region, (text) => hintsOn(text).hints.length > 0);
  if (last < 0) return { body: region, hints: [], announced: [] };
  let first = last;
  while (first > 0 && isHintLine(region[first - 1]!.text)) first--;
  const block = region.slice(first, last + 1).map(({ text, row }) => ({ row, ...hintsOn(text) }));
  const words = block.flatMap(({ others, row }) => others.map((text) => ({ text, row })));
  return {
    body: [...region.slice(0, first), ...words],
    hints: block.flatMap(({ hints }) => hints),
    announced: region.slice(last + 1).map(({ text }) => text),
  };
}

const isHintLine = (text: string) => {
  const { hints, others } = hintsOn(text);
  return hints.length > 0 && others.length === 0 && !g.INLINE_SLIDER.test(text);
};

function hintsOn(text: string): { hints: Hint[]; others: string[] } {
  const hints: Hint[] = [];
  const others: string[] = [];
  for (const words of text.split(g.HINT_SEPARATOR)) {
    const part = words.trim();
    const [, chord, action] = g.HINT.exec(part) ?? [];
    if (chord && action) hints.push({ chord, action });
    else others.push(part);
  }
  return { hints, others };
}

/** The title, and the tabs beside it, whose selected one the next line names. */
function readHead(body: Line[]): Pick<Panel, 'title' | 'from' | 'tabs'> & { rest: Line[] } {
  const [first, second] = body;
  const text = first?.text.trim() ?? '';
  const selected = g.TAB_BODY.exec(second?.text ?? '')?.[1];
  if (selected && text.includes(`${selected} (selected)`)) {
    const [head = '', ...others] = text.split(/ {2,}/);
    const title = head.replace(` ${selected} (selected)`, '');
    const names = title === head ? others : [`${selected} (selected)`, ...others];
    const tabs = names.map((name) => ({
      name: name.replace(g.SELECTED, ''),
      selected: g.SELECTED.test(name),
    }));
    return { title, from: null, tabs, rest: body.slice(2) };
  }
  const [title = '', from = null] = text.split(' · from ');
  return { title, from, tabs: [], rest: body.slice(1) };
}

/** The line that takes an answer, when the panel has one. */
function readInput(rest: Line[], cursorRow: number): PanelInput | null {
  for (const { text, row } of [...rest].reverse()) {
    const number = g.NUMBER_PROMPT.exec(text);
    if (number) {
      return {
        kind: 'number',
        min: Number(number[1]),
        max: Number(number[2]),
        several: number[3] !== undefined,
        typed: number[4]!.trim(),
      };
    }
    const confirm = g.CONFIRM_PROMPT.exec(text);
    if (confirm) return { kind: 'confirm', typed: confirm[1]!.trim() };
    const entry = g.TEXT_PROMPT.exec(text) ?? (row === cursorRow ? g.TEXT_ENTRY.exec(text) : null);
    if (entry) return { kind: 'text', value: entry[1] ?? '' };
  }
  return null;
}

/**
 * The rows of the options the prompt asks about: counted down from its highest
 * number, going up, so a numbered list in a plan or a question is never one.
 */
function optionRows(rest: Line[], input: PanelInput | null): Set<number> {
  const keys =
    input?.kind === 'confirm'
      ? ['n', 'y']
      : input?.kind === 'number'
        ? Array.from({ length: input.max - input.min + 1 }, (_, i) => String(input.max - i))
        : listedKeys(rest);
  const rows: number[] = [];
  for (const { text, row } of [...rest].reverse()) {
    const key = g.NUMBERED.exec(text)?.[1] ?? g.YES_NO.exec(text)?.[1];
    if (key !== undefined && key === keys[rows.length]) rows.push(row);
  }
  return new Set(rows.length === keys.length ? rows : []);
}

/** While text is entered for an option, or a search has the cursor, no line names the range. */
function listedKeys(rest: Line[]): string[] {
  const last = Number(
    rest
      .map(({ text }) => g.NUMBERED.exec(text)?.[1])
      .filter(Boolean)
      .pop() ?? 0,
  );
  return Array.from({ length: last }, (_, i) => String(last - i));
}

interface ItemContext {
  cursorRow: number;
  isForm: boolean;
  isOption: boolean;
  input: PanelInput | null;
}

function readItem({ text, row }: Line, context: ItemContext): PanelItem {
  const focused = row === context.cursorRow;
  let m: RegExpExecArray | null;
  if (context.isOption) return readOption(text);
  if (context.isForm) {
    if ((m = g.FIELD_OPTION.exec(text))) {
      return { kind: 'fieldOption', label: m[2]!, checked: !m[3], focused: m[1] === '❯' };
    }
    if ((m = g.FIELD.exec(text))) {
      return {
        kind: 'field',
        label: m[2]!.trim(),
        required: m[3] === '*',
        value: m[5]!.trim(),
        focused: m[1] === '❯',
        expanded: m[4] ? m[4] === 'expanded' : null,
      };
    }
  }
  if ((m = g.ROW.exec(text))) return { kind: 'row', state: m[1]!, label: m[2]!, focused };
  if ((m = g.SEARCH.exec(text))) return { kind: 'search', value: m[1] ?? '', focused };
  if ((m = g.MORE.exec(text))) {
    return { kind: 'more', count: Number(m[1]), where: m[2] === 'above' ? 'above' : 'below' };
  }
  if ((m = g.SLIDER.exec(text))) {
    return { kind: 'slider', label: m[1]!, value: m[2]!, at: Number(m[3]), of: Number(m[4]) };
  }
  if ((m = g.INLINE_SLIDER.exec(text))) {
    return { kind: 'slider', label: null, value: m[1]!, at: null, of: null };
  }
  if (g.CHOICE.test(text)) {
    const options = text.trim().split(/ {2,}/);
    return {
      kind: 'choice',
      options: options.map((label) => ({
        label: label.replace(g.SELECTED, ''),
        selected: g.SELECTED.test(label),
      })),
    };
  }
  if ((m = g.QUOTE.exec(text))) return { kind: 'quote', text: m[1]! };
  return { kind: 'text', text };
}

function readOption(text: string): PanelItem {
  const [, key = '', words = ''] = g.NUMBERED.exec(text) ?? g.YES_NO.exec(text) ?? [];
  const [label = '', ...description] = words
    .replace(g.OPTION_SELECTED, '')
    .replace(g.OPTION_DISABLED, '')
    .replace(g.OPTION_OPENS, '')
    .split(' — ');
  return {
    kind: 'option',
    key,
    label,
    description: description.join(' — ').replace(/^· /, '') || null,
    selected: g.OPTION_SELECTED.test(words),
    disabled: g.OPTION_DISABLED.test(words),
    opens: g.OPTION_OPENS.test(words),
  };
}

/** How a panel without a line for the answer is worked, from what it holds. */
function inputOf(items: PanelItem[]): PanelInput {
  const has = (kind: PanelItem['kind']) => items.some((item) => item.kind === kind);
  if (has('field')) return { kind: 'form' };
  if (has('slider')) return { kind: 'slider' };
  if (has('choice')) return { kind: 'choice' };
  if (has('row') || has('option') || has('search')) return { kind: 'rows' };
  return { kind: 'read' };
}

function isAnswerable(input: PanelInput, options: number, hints: Hint[]): boolean {
  if (input.kind === 'number' || input.kind === 'confirm') return options > 0;
  return input.kind === 'text' || hints.length > 0;
}
