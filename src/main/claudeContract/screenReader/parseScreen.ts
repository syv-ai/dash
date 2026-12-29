import type { ChatTurn, Hint, Panel, PanelInput, PanelItem } from '@shared/conversation/panel';
import { CLOSE_PANE } from '@shared/conversation/pane';
import * as g from './grammar';
import { hintOf } from './readers/hintActions';
import { leaveIn } from './readers/leave';
import { questionsIn } from './readers/questions';
import { shownScriptIn } from './readers/scripts';
import { tasksIn } from './readers/tasks';
import { copiedIn, copyOf, heldIn, rowOf, settingsOf, switchOf } from './readers/values';
import type { Compose, Frame, Pane, Screen } from './types';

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
 * What the end of the screen shows. The transcript above it scrolls, may be
 * drawn twice after an attach, and holds text a tool printed, so nothing up
 * there is trusted. `sessionName` is the name Claude Code writes on a line of
 * its own: right above the message box or a command's panel, right below a
 * prompt.
 */
export function parseScreen(screen: Screen, sessionName: string | null): Frame {
  const lines = screen.lines.map((text, row) => ({ text, row }));
  const ended = lastIndex(lines, (text) => g.ENDED.test(text));
  const all = lines
    .slice(0, ended < 0 ? undefined : ended)
    .filter(({ text }) => !matches(g.ATTACHING, text));
  const named = lastIndex(all, (text) => text === nameLine(sessionName));
  const above = all.slice(0, named < 0 ? 0 : named);
  const below = all.slice(named + 1);
  const found = named < 0 ? byShape(below.filter(isWritten)) : byName(above, below);
  return 'region' in found
    ? { kind: 'panel', panel: readPanel(found, screen) }
    : readCompose(found, screen.cursor);
}

const nameLine = (sessionName: string | null) => ` ${sessionName}`;

/** Whether the session has drawn anything yet in this mode. */
export function isDrawn({ lines }: Screen, sessionName: string | null): boolean {
  if (!lines.some((text) => text.trim() !== '' && !matches(g.ATTACHING, text))) return false;
  // With its name on a line it is this mode's screen, whatever a tool printed there.
  if (lines.includes(nameLine(sessionName))) return true;
  return !lines.some(
    (text, i) => g.OLD_LOOK.rule.test(text) && g.OLD_LOOK.box.test(lines[i + 1] ?? ''),
  );
}

const isWritten = ({ text }: Line) => text.trim() !== '';

/** The message box: the lines over it since the transcript's last, and what is in it. */
interface Box {
  above: Line[];
  /** No turn runs: the transcript's last line says one is over. */
  isIdle: boolean;
  drafted: Line[];
  shell: boolean;
}
/** A prompt or panel; not `sure` when its first line could be another. */
interface Region {
  region: Line[];
  sure: boolean;
  /** Of a side chat, what is said in it, with its blank lines. */
  said?: Line[];
}

/** What is open, by the line with the session's name. Both have their blank lines, which a draft or an answer may hold. */
function byName(over: Line[], below: Line[]): Box | Region {
  const above = over.filter(isWritten);
  const last = lastTranscript(above);
  const notes = above.slice(last + 1);
  const isIdle = g.TURN_OVER.test(above[last]?.text ?? '');
  if (g.SHELL_MODE.test(notes.filter(({ text }) => !g.EFFORT.test(text)).at(-1)?.text ?? '')) {
    return { above: notes, isIdle, drafted: below, shell: true };
  }
  const written = below.filter(isWritten);
  if (!written.length) return promptAbove(above);
  const first = below.findIndex(isWritten);
  // A draft may hold a line like a prompt's first, but hardly one that says how to answer it too.
  const drawnOver = [g.PROMPT_HEAD, g.ANSWERABLE].every((rules) =>
    written.some(({ text }) => matches(rules, text)),
  );
  if (g.COMPOSER.test(written[0]!.text) && !drawnOver) {
    return viewAbove(over) ?? { above: notes, isIdle, drafted: below.slice(first), shell: false };
  }
  return g.COMPOSER.test(written[0]!.text) ? byShape(written) : { region: written, sure: true };
}

/** The view a command opened over the turn that runs, though the message box still stands below. */
function viewAbove(over: Line[]): Region | null {
  const last = over.slice(lastTranscript(over) + 1);
  const headed = last.findIndex(({ text }) => matches(g.VIEW_HEAD, text));
  const start = headed < 0 ? belowProgress(last) : headed;
  const isChatHead = g.CHAT_HEAD.test(last[start]?.text ?? '');
  // A chat's hints come and go (a notice takes their place), its last line doesn't.
  const end = isChatHead
    ? lastIndex(last, (text) => text === CLOSE_PANE)
    : lastIndex(last, (text) => matches(g.ANSWERABLE, text)) + 1;
  if (start < 0 || start >= end) return null;
  const region = withWholeEntry(last.slice(start, end));
  const entry = isChatHead ? lastIndex(region, (text) => g.CHAT_ENTRY_HEAD.test(text)) : -1;
  return {
    region: region.filter(isWritten),
    sure: true,
    ...(entry > 0 && { said: region.slice(1, entry) }),
  };
}

/** Where a view that names no command starts, below what the turn says of its progress; -1 where none is open. */
function belowProgress(last: Line[]): number {
  // A view takes Escape, and the hint that it interrupts goes.
  if (last.some(({ text }) => g.BUSY.test(text))) return -1;
  const tip = lastIndex(last, (text) => g.TIP.test(text));
  const progress = tip < 0 ? last.findIndex(({ text }) => g.SPINNER.test(text)) : tip;
  return progress < 0 ? -1 : progress + 1;
}

/** The lines with a chat's entry on one of them, however many it takes on screen. */
function withWholeEntry(region: Line[]): Line[] {
  const from = lastIndex(region, (text) => g.CHAT_ENTRY_HEAD.test(text));
  const to = lastIndex(region, (text) => g.CHAT_ENTRY_END.test(text));
  if (from < 0 || to <= from) return region;
  const text = region
    .slice(from, to + 1)
    .map((line) => line.text)
    .join('');
  return [...region.slice(0, from), { text, row: region[from]!.row }, ...region.slice(to + 1)];
}

/**
 * The prompt that ends the lines. What it asks about may hold lines like the
 * transcript's or another prompt's first (a plan does, and what Claude gives an
 * MCP tool), and so may what a tool printed above it. Where either could be the
 * one, it shows from the earliest: a prompt shown plain costs little, one shown
 * as another has the person allow what they didn't read. An answered prompt
 * leaves the screen, so a second first line is always a doubt.
 */
function promptAbove(lines: Line[]): Region {
  const over = lastIndex(lines, (text) => g.TURN_OVER.test(text));
  const heads = lines.flatMap(({ text }, i) => {
    const isHead = matches(i > over ? g.PROMPT_HEAD : g.OWN_HEAD, text);
    return isHead ? [i] : [];
  });
  const [first] = heads;
  if (first === undefined) {
    const rewind = lastIndex(lines, (text) => g.REWIND_INTRO.test(text)) - 1;
    const last = lastTranscript(lines);
    const sure = rewind > last || !g.CALLED.test(lines[last]?.text ?? '');
    return { region: lines.slice(Math.max(rewind, last + 1)), sure };
  }
  const rest = lines.slice(first + 1).map(({ text }) => text);
  const between = lines.slice(first, heads.at(-1));
  const isDoubted =
    rest.some((text) => matches(g.OWN_HEAD, text) || g.SAID.test(text)) ||
    between.some(({ text }) => matches(g.TRANSCRIPT, text));
  return { region: lines.slice(first), sure: !isDoubted };
}

/** What is open where no line has the session's name (a subagent's view, a session without one). */
function byShape(lines: Line[]): Box | Region {
  const at = lastIndex(
    lines,
    (text) => g.COMPOSER.test(text) || g.SHELL_MODE.test(text) || g.MODE.test(text),
  );
  const found = lines[at]?.text ?? '';
  const shell = g.SHELL_MODE.test(found);
  const below = lines.slice(at + 1);
  const isOld = below.some(({ text }) => matches([...g.ANSWERABLE, ...g.TRANSCRIPT], text));
  if (isOld || (!shell && !g.COMPOSER.test(found))) {
    return promptAbove(lines);
  }
  const last = lastTranscript(lines, at);
  return {
    above: lines.slice(last + 1, at + (shell ? 1 : 0)),
    isIdle: g.TURN_OVER.test(lines[last]?.text ?? ''),
    drafted: shell ? below : lines.slice(at),
    shell,
  };
}

const lastTranscript = (lines: Line[], before = lines.length) =>
  lastIndex(lines.slice(0, before), (text) => matches(g.TRANSCRIPT, text));

// ── The message box ─────────────────────────────────────────

function readCompose(found: Box, cursor: Screen['cursor']): Compose {
  const { drafted, shell } = found;
  const { pane, others } = splitPane(found, cursor);
  const above = others.map(({ text }) => text);
  const announced = drafted.slice(-1).filter(({ text }) => g.ANNOUNCED.test(text));
  const box = announced.length ? drafted.slice(0, -1) : drafted;
  // In shell mode the box has no mark: the effort line under its heading is a note.
  const note = shell ? box.slice(0, 1).filter(({ text }) => g.EFFORT.test(text)) : [];
  const { draft, ahead } = splitAtCursor(box.slice(note.length), cursor, shell);
  const known = [g.MODE, g.QUEUED, g.PROMPT_COMING, g.BEHIND_TEXT, g.SHELL_MODE];
  return {
    kind: 'compose',
    draft,
    ahead,
    shell,
    mode:
      above
        .map((text) => g.MODE.exec(text)?.[1])
        .filter(Boolean)
        .pop() ?? null,
    busy: above.some((text) => g.BUSY.test(text)),
    queued: above.some((text) => g.QUEUED.test(text)),
    promptComing: above.some((text) => g.PROMPT_COMING.test(text)),
    promptBehind: above.some((text) => g.BEHIND_TEXT.test(text)),
    pane,
    notes: [
      ...above.filter((text) => !matches(known, text)),
      ...[...note, ...announced].map(({ text }) => text),
    ],
  };
}

/** What may stand between a pane and the message box. */
const UNDER_PANE = [g.MODE, g.EFFORT, g.PROMPT_COMING, g.BEHIND_TEXT, g.SHELL_MODE];

/**
 * A mod's pane, told by its last line and by where that stands: under what the
 * turn says of its progress, and right over the message box's own lines, but for
 * what mods have pinned. Nothing
 * marks where it starts, so what a command printed right above it is in it too.
 */
function splitPane(
  { above: over, isIdle }: Box,
  cursor: Screen['cursor'],
): { pane: Pane | null; others: Line[] } {
  const end = lastIndex(over, (text) => text === CLOSE_PANE) + 1;
  const start = isIdle ? 0 : headEnd(over);
  const next = over.slice(end).find(({ text }) => !g.PINNED.test(text));
  if (end <= start || (next && !matches(UNDER_PANE, next.text)))
    return { pane: null, others: over };
  const lines = over.slice(start, end);
  const line = lines.findIndex(({ row }) => row === cursor.y);
  return {
    pane: {
      lines: lines.map(({ text }) => text),
      cursor: line < 0 ? null : { line, x: cursor.x },
    },
    others: [...over.slice(0, start), ...over.slice(end)],
  };
}

/** Where the turn's own lines end: what is queued, its progress and the tip under that. The first are the turn's, later ones a pane's. */
function headEnd(over: Line[]): number {
  const progress = over.findIndex(({ text }) => g.SPINNER.test(text));
  if (progress < 0) return lastIndex(over, (text) => g.QUEUED.test(text)) + 1;
  return progress + (g.TIP.test(over[progress + 1]?.text ?? '') ? 2 : 1);
}

/** The box's text up to the cursor and past it; all of it is the draft while the cursor is elsewhere (in a list of suggestions). */
function splitAtCursor(box: Line[], cursor: Screen['cursor'], shell: boolean) {
  const lines = box.map(({ text, row }, i) => {
    const typed = shell || i > 0 ? text : (g.COMPOSER.exec(text)?.[1] ?? '');
    const at = row === cursor.y ? Math.max(0, cursor.x - (text.length - typed.length)) : null;
    return { typed, at };
  });
  const on = lines.findIndex(({ at }) => at !== null);
  const all = lines.map(({ typed }) => typed).join('\n');
  if (on < 0) return { draft: all, ahead: '' };
  const before = [
    ...lines.slice(0, on).map(({ typed }) => typed),
    lines[on]!.typed.slice(0, lines[on]!.at!),
  ];
  const draft = before.join('\n');
  return { draft, ahead: all.slice(draft.length) };
}

// ── A prompt or panel ───────────────────────────────────────

function readPanel({ region, sure, said }: Region, { cursor: at, cols }: Screen): Panel {
  const cursorRow = at.y;
  const { body, hints, announced } = splitHints(region);
  const head = readHead(body);
  const { title, from, tabs, rest, over } = menuOver(body, head, hints) ?? { ...head, over: null };
  const isForm = body.some(({ text }) => g.FORM_HEAD.test(text));
  const onTabs = tabs.length > 0 && body[0]?.row === cursorRow;
  const settings = settingsOf({ title, tabs });
  const isConfig = !!settings?.hasSwitches;
  const entry = readInput(rest, cursorRow, hints);
  const input =
    entry?.input ??
    (onTabs ? inputBelowTabs(rest, hints, isConfig) : null) ??
    emptyList(rest, cursorRow, hints);
  const options = optionRows(rest, input);
  const grouped = input ? new Set<number>() : groupedRows(rest);
  const isPrompt = region.some(({ text }) => matches(g.PROMPT_HEAD, text));
  const isUnmarked = g.UNMARKED_HEAD.test(title);
  const change = isPrompt && !isUnmarked ? changeIn(rest, g.NEW_FILE.test(title)) : null;
  // What a permission is asked for shows as it stands, though a line of it looks like a row or a search.
  const isAskedFor = ({ row }: Line) =>
    g.LEAVE_HEAD.test(title) && [...options].every((option) => row < option);
  const read = rest
    .filter(({ row }) => row !== entry?.row)
    .flatMap((line): PanelItem[] => {
      if (change?.rows.has(line.row)) return line.row === change.row ? [change.item] : [];
      if (isAskedFor(line)) return [isUnmarked ? textOf(line) : quoteOf(line)];
      const isOption = options.has(line.row);
      const isGrouped = grouped.has(line.row);
      return [readItem(line, { cursorRow, isForm, isOption, isGrouped })];
    });
  const whole = grouped.size ? read : withWholeRows(read);
  const items = isConfig ? settingsIn(whole) : whole;
  const settled = input ?? inputOf(items);
  const cursor = region.findIndex(({ row }) => row === cursorRow);
  const script = settled.kind === 'read' ? shownScriptIn({ items }) : null;
  const tasks = tasksIn({ title, items });
  const asks = leaveIn({ title, items }) ?? questionsIn({ title, items, input: settled });
  return {
    fidelity: sure && isAnswerable(settled, options.size, hints) ? 'parsed' : 'plain',
    title,
    from,
    tabs,
    over,
    onTabs,
    isPrompt,
    input: settled,
    items,
    hints,
    announced,
    raw: region.map(({ text }) => text),
    ...(said &&
      entry && { chat: { turns: turnsIn(said, cols), notice: noticeIn(rest, entry.row) } }),
    ...(asks && { asks }),
    ...(settings && { settings }),
    ...(script && { script }),
    ...(tasks && { tasks }),
    ...copiedIn(items),
    cursor: cursor < 0 ? null : cursor,
  };
}

type Head = Pick<Panel, 'title' | 'from' | 'tabs'> & { rest: Line[] };

/**
 * The menu for one row of a list, which stays on screen above it: the line right
 * over its options names it, and only what follows is its own.
 */
function menuOver(
  body: Line[],
  { title, from, rest }: Head,
  hints: Hint[],
): (Head & Pick<Panel, 'over'>) | null {
  const goesBack = hints.some(({ does }) => does === 'back');
  const searched = rest.findIndex(({ text }) => g.SEARCH.test(text));
  const first = rest.findIndex(({ text }) => g.NUMBERED.test(text));
  if (!goesBack || searched < 0 || first - 1 <= searched) return null;
  const named = rest[first - 1]!;
  const lines = body.slice(0, body.indexOf(named)).map(({ text }) => text);
  return {
    title: named.text,
    from,
    tabs: [],
    rest: rest.slice(first),
    over: { title, lines, detail: detailIn(lines, named.text) },
  };
}

/** What the rows of a list say of the one a menu's title ends in; null where two so named differ. */
function detailIn(lines: string[], menu: string): string | null {
  const said = lines.flatMap((line) => {
    const detail = g.OPTION_DETAIL.exec(line)?.[1];
    const name = line.replace(g.OPTION_MARK, '').replace(g.OPTION_DETAIL, '');
    return detail && menu.endsWith(` ${name}`) ? [detail] : [];
  });
  return new Set(said).size === 1 ? said[0]! : null;
}

const NO_OPTIONS: PanelInput = { kind: 'number', min: 1, max: 0, several: false, typed: '' };

/** A list whose search found nothing: it has no option to ask for, and can be searched again. */
function emptyList(rest: Line[], cursorRow: number, hints: Hint[]): PanelInput | null {
  const isSearched = rest.some(({ text, row }) => g.SEARCH.test(text) && row !== cursorRow);
  const canSearch = hints.some(({ does }) => does === 'search');
  const hasRows =
    groupedRows(rest).size > 0 ||
    rest.some(({ text }) => g.ROW.test(text) || g.NUMBERED.test(text));
  return isSearched && canSearch && !hasRows ? NO_OPTIONS : null;
}

/** The rows of a list with headings among them, which stands below its search; none in a list of another shape. */
function groupedRows(rest: Line[]): Set<number> {
  const searched = rest.findIndex(({ text }) => g.SEARCH.test(text));
  const isOther = rest.some(({ text }) => g.ROW.test(text) || g.NUMBERED.test(text));
  if (searched < 0 || isOther) return new Set();
  const rows = rest
    .slice(searched + 1)
    .filter(({ text }) => g.GROUPED_ROW.test(text) && !matches([g.MORE, g.OPTION_MARK], text));
  return new Set(rows.map(({ row }) => row));
}

/** The change a prompt asks about, its lines as one item, and the rows it stands on. */
function changeIn(rest: Line[], isNew: boolean) {
  const first = rest.findIndex(({ text }) => g.DIFF_START.test(text));
  if (first < 0) return null;
  const lines: string[] = [];
  const rows = new Set<number>();
  for (const { text, row } of rest.slice(first)) {
    const goesOn = g.DIFF_GOES_ON.exec(text);
    const line = isNew ? g.NEW_LINE.exec(text) : g.DIFF_LINE.exec(text);
    if (line) lines.push(isNew ? `+${line[1] ?? ''}` : `${line[1] ?? ' '}${line[2] ?? ''}`);
    else if (goesOn && lines.length) lines.push(lines.pop()!.trimEnd() + goesOn[2]!);
    else break;
    rows.add(row);
  }
  return { row: rest[first]!.row, rows, item: { kind: 'diff', lines } satisfies PanelItem };
}

/** Rows broken over lines, each whole again. */
function withWholeRows(items: PanelItem[]): PanelItem[] {
  const whole: PanelItem[] = [];
  for (const item of items) {
    const last = whole.at(-1);
    if (item.kind === 'text' && last?.kind === 'row' && g.ROW_GOES_ON.test(item.text)) {
      whole[whole.length - 1] = rowOf(last.state, `${last.label} ${item.text}`, last.focused);
    } else whole.push(item);
  }
  return whole;
}

/** What is said in a side chat. Lines broken only for the screen's width are whole again. */
function turnsIn(said: Line[], cols = Infinity): ChatTurn[] {
  const lines: string[] = [];
  said.forEach(({ text }, i) => {
    const before = said[i - 1]?.text.length ?? 0;
    const [word = ''] = text.trimStart().split(' ');
    const isBroken = word !== '' && before + 1 + word.length > cols;
    if (isBroken) lines.push(`${lines.pop()!.trimEnd()} ${text.trimStart()}`);
    else lines.push(text);
  });
  const turns: { question: string[]; answer: string[] | null }[] = [];
  for (const line of lines) {
    const turn = turns.at(-1);
    const asked = g.CHAT_ASKED.exec(line);
    const answered = g.CHAT_ANSWERED.exec(line);
    if (asked) turns.push({ question: [asked[1]!], answer: null });
    else if (!turn || g.CHAT_ANSWERING.test(line)) continue;
    else if (turn.answer) turn.answer.push(line);
    else if (answered) turn.answer = [answered[1]!];
    else if (g.CHAT_UNANSWERED.test(line)) turn.answer = [line];
    else turn.question.push(line);
  }
  const whole = (words: string[]) => words.join('\n').trim();
  return turns.map(({ question, answer }) => ({
    question: whole(question),
    answer: answer && whole(answer),
  }));
}

/** What a chat says below its entry, where its hints are otherwise. */
const noticeIn = (rest: Line[], entryRow: number): string | null =>
  rest
    .filter(({ row }) => row > entryRow)
    .map(({ text }) => text)
    .join(' ') || null;

/** Whether a panel is about to be another: it says that it loads or saves something, or its tab has nothing in it yet. */
export const isPassing = (panel: Panel): boolean => {
  const { isPrompt, title, items, tabs } = panel;
  // What was asked for shows at once: its answer may take a while.
  if (isPrompt || panel.chat || g.ASKED.test(title)) return false;
  if (items.length === 0) return tabs.length > 0;
  return items.some((item) => item.kind === 'text' && g.PASSING.test(item.text));
};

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
    if (chord && action) hints.push(hintOf(chord, action));
    else if (!g.ELSEWHERE.test(part)) others.push(part);
  }
  return { hints, others };
}

/** The title, and the tabs beside it, whose selected one the next line names. */
function readHead(body: Line[]): Head {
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
  const asked = askedBefore(body);
  if (asked > 0)
    return { title: body[asked]!.text, from: null, tabs: [], rest: body.slice(asked + 1) };
  const [title = '', from = null] = text.split(' · from ');
  return { title, from, tabs: [], rest: body.slice(1) };
}

/** How many questions asked earlier a command's view names above the one it answers. */
function askedBefore(body: Line[]): number {
  const command = g.COMMAND_HEAD.exec(body[0]?.text ?? '')?.[0];
  if (!command) return 0;
  const end = body.findIndex(({ text }) => !text.startsWith(command));
  return (end < 0 ? body.length : end) - 1;
}

/** The line that takes an answer, when the panel has one, and its row. */
function readInput(
  rest: Line[],
  cursorRow: number,
  hints: Hint[],
): { input: PanelInput; row: number } | null {
  for (const { text, row } of [...rest].reverse()) {
    const number = g.NUMBER_PROMPT.exec(text);
    if (number) {
      const [, min, max, several, typed = ''] = number;
      return {
        input: {
          kind: 'number',
          min: Number(min),
          max: Number(max),
          several: several !== undefined,
          typed: typed.trim(),
        },
        row,
      };
    }
    if (g.NOTHING_TO_SELECT.test(text)) return { input: NO_OPTIONS, row };
    const confirm = g.CONFIRM_PROMPT.exec(text);
    if (confirm) return { input: { kind: 'confirm', typed: confirm[1]!.trim() }, row };
    const asked = g.CHAT_ENTRY.exec(text);
    if (asked) return { input: { kind: 'text', value: asked[1]!.trim() }, row };
    const entry = g.TEXT_PROMPT.exec(text) ?? (row === cursorRow ? g.TEXT_ENTRY.exec(text) : null);
    if (entry) return { input: { kind: 'text', value: entry[1] ?? '' }, row };
  }
  const empty = rest.filter(({ text }) => g.EMPTY_ENTRY.test(text));
  return empty.length === 1 && hints.some(({ chord }) => chord === 'enter')
    ? { input: { kind: 'text', value: '' }, row: empty[0]!.row }
    : null;
}

/** Options under tabs that have the keyboard: some panels ask for a number only once ↓ is on the options, which the settings don't say. */
function inputBelowTabs(rest: Line[], hints: Hint[], isConfig: boolean): PanelInput | null {
  const max = listedKeys(rest).length;
  const input: PanelInput = { kind: 'number', min: 1, max, several: false, typed: '' };
  const canEnter = isConfig || hints.some(({ chord }) => chord === '↓');
  return canEnter && optionRows(rest, input).size > 0 ? input : null;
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
  isGrouped: boolean;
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
        holds: heldIn(m[5]!.trim()),
        focused: m[1] === '❯',
        expanded: m[4] ? m[4] === 'expanded' : null,
      };
    }
  }
  if (context.isGrouped && (m = g.GROUPED_ROW.exec(text))) {
    const label = [m[2], m[3]].filter(Boolean).join(', ');
    return rowOf(m[1]!, label, focused);
  }
  if ((m = g.ROW.exec(text))) return rowOf(m[1]!, m[2]!, focused);
  if ((m = g.SEARCH.exec(text))) {
    const placeholder = m[1] === undefined ? text : null;
    return { kind: 'search', value: m[1] ?? '', placeholder, focused };
  }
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
  return quoteOf({ text });
}

const textOf = ({ text }: Pick<Line, 'text'>): PanelItem => ({ kind: 'text', text });

function quoteOf(line: Pick<Line, 'text'>): PanelItem {
  const [, quoted] = g.QUOTE.exec(line.text) ?? [];
  return quoted === undefined ? textOf(line) : { kind: 'quote', text: quoted };
}

function readOption(text: string): PanelItem {
  const [, key = '', words = ''] = g.NUMBERED.exec(text) ?? g.YES_NO.exec(text) ?? [];
  const said = words
    .replace(g.OPTION_SELECTED, '')
    .replace(g.OPTION_DISABLED, '')
    .replace(g.OPTION_OPENS, '')
    .replace(g.OPTION_MARK, '');
  const detail = g.OPTION_DETAIL.exec(said)?.[1] ?? null;
  // One with a detail is named by its title, which may hold a dash of its own.
  const [label = '', ...description] = detail
    ? [said.replace(g.OPTION_DETAIL, '')]
    : said.split(' — ');
  return {
    kind: 'option',
    key,
    label,
    description: description.join(' — ').replace(/^· /, '') || null,
    detail,
    selected: g.OPTION_SELECTED.test(words),
    disabled: g.OPTION_DISABLED.test(words),
    opens: g.OPTION_OPENS.test(words),
    ...copyOf(label),
  };
}

/** Settings, each with what it is set to and the lines under it, which are about it. */
function settingsIn(items: PanelItem[]): PanelItem[] {
  const settings: PanelItem[] = [];
  for (const item of items) {
    const last = settings.at(-1);
    if (item.kind === 'option') {
      const [, label = item.label, value] = g.SETTING.exec(item.label) ?? [];
      settings.push({ ...item, label, value, ...switchOf(value) });
    } else if (item.kind === 'text' && last?.kind === 'option') {
      last.description = [last.description, item.text].filter(Boolean).join(' ');
    } else settings.push(item);
  }
  return settings;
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
  if (input.kind === 'number' || input.kind === 'confirm')
    return options > 0 || (input.kind === 'number' && input.max === 0);
  return input.kind === 'text' || hints.length > 0;
}
