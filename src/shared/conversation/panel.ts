import type { BackgroundTask } from './backgroundTasks';
/**
 * A prompt or panel Claude Code has open, as its screen says it: main reads it
 * (`claudeContract/screenReader`), and the conversation's dock draws it.
 */

export type PanelInput =
  | { kind: 'number'; min: number; max: number; several: boolean; typed: string }
  | { kind: 'confirm'; typed: string }
  | { kind: 'text'; value: string }
  | { kind: 'form' }
  | { kind: 'slider' }
  | { kind: 'choice' }
  | { kind: 'rows' }
  | { kind: 'read' };

/** A question in a side chat, and its answer once there is one. */
export interface ChatTurn {
  question: string;
  answer: string | null;
}

export interface Panel {
  /** `plain`: how to answer it, or where it begins, wasn't recognised, so only its lines can be trusted. */
  fidelity: 'parsed' | 'plain';
  title: string;
  /** Who asks, when it isn't the main conversation ("the general-purpose agent"). */
  from: string | null;
  /** `count`: how many a list's tab holds, once that has been seen. */
  tabs: { name: string; selected: boolean; count?: number }[];
  /** The list a menu for one of its rows was opened over, which is still on screen behind it; `detail` is what that says of the row. */
  over: { title: string; lines: string[]; detail: string | null } | null;
  /** The keyboard is on the tabs: what is typed goes to them, not to the options, until ↓ leaves them. */
  onTabs: boolean;
  /** Something is asked, and an answer closes it; a command's panel may stay open after one. */
  isPrompt: boolean;
  input: PanelInput;
  items: PanelItem[];
  hints: Hint[];
  /** What the screen reader is told after the panel: it repeats the focused item. */
  announced: string[];
  /** The panel's lines, word for word. */
  raw: string[];
  /**
   * For a chat beside the conversation (`/btw`), which stays open however much
   * is said in it: the last of its turns, and what it says of the last key.
   */
  chat?: { turns: ChatTurn[]; notice: string | null };
  /** What a prompt asks, where it is one of a known kind. */
  asks?: Asked;
  /** Which part of Claude Code's settings it is. Each has a command of its own, so none is a tab of another here. */
  settings?: { part: string; hasSwitches: boolean };
  /** The script it is about, one that runs in the background or did. */
  script?: ShownScript;
  /** What runs in the background, of the panel that lists it. */
  tasks?: BackgroundTask[];
  /** The link it says it copied. */
  copied?: string;
  /** Which of them the cursor is on: the row an arrow key moves; null for none. */
  cursor: number | null;
}

/** What a key does that Dash has a control of its own for, or puts in its own words. */
export type HintDoes =
  | 'search'
  | 'note'
  | 'edit'
  | 'back'
  | 'close'
  | 'open'
  | 'browse'
  | 'fork'
  | 'adjust';

export interface Hint {
  chord: string;
  /** In Claude Code's words. */
  action: string;
  does?: HintDoes;
}

/** A script in the background as `/tasks` shows it. */
export interface ShownScript {
  /** How it stands, in Claude Code's words ("running", "under a minute"). */
  facts: string[];
  command: string;
  /** Null before it wrote any. */
  output: string | null;
  /** How much of the output that is. */
  extent: string | null;
}

/** Leave Claude asks for, and what there is to judge it by. */
export interface AskedLeave {
  kind: 'leave';
  /** `other`: a kind not known here, which keeps all its words. */
  to: 'run' | 'edit' | 'create' | 'overwrite' | 'read' | 'fetch' | 'plan' | 'other';
  /** Claude Code's own question, for a plan and a kind not known. */
  question: string | null;
  /** The file to edit, create or overwrite. */
  file: string | null;
  /** What it is about, or what Claude says it is for. */
  about: string | null;
  /** The lines that hold a shell command, with what Claude Code has to say of it under it. */
  command: string[] | null;
  /** The plan, as Markdown. */
  plan: string | null;
  items: PanelItem[];
}

/** One of the questions Claude asks together. */
export interface QuestionStep {
  name: string;
  state: 'answered' | 'now' | 'next';
}

/** The questions Claude asks, at the one on screen. */
export interface AskedQuestions {
  kind: 'questions';
  steps: QuestionStep[];
  /** Each has an answer, and it asks whether to send them. */
  isReview: boolean;
  question: string | null;
  /** The key of the option for an answer in the person's own words; null where none is offered. */
  ownKey: string | null;
  /** What else stands over the options: the answers, before they are sent. */
  items: PanelItem[];
}

export type Asked = AskedLeave | AskedQuestions;

export type PanelItem =
  | { kind: 'text'; text: string }
  | { kind: 'quote'; text: string }
  /** What an edit would change: `+`, `-` or a space, then the line. */
  | { kind: 'diff'; lines: string[] }
  | {
      kind: 'option';
      /** What to type for it. */
      key: string;
      label: string;
      description: string | null;
      /** What a row in a list says at its end ("private · 11h ago"). */
      detail: string | null;
      /** What a setting is set to. */
      value?: string;
      /** The same for one that is a switch. */
      isOn?: boolean;
      /** Picking it copies a link, which the panel then says. */
      copiesLink?: boolean;
      selected: boolean;
      disabled: boolean;
      opens: boolean;
    }
  | {
      kind: 'row';
      state: string;
      /** For a row whose state is that alone. */
      isChecked?: boolean;
      label: string;
      name: string;
      /** What the label says after the name. */
      about: string | null;
      focused: boolean;
    }
  /** `placeholder` is what stands there while it is empty ("Search artifacts…"). */
  | { kind: 'search'; value: string; placeholder: string | null; focused: boolean }
  | { kind: 'more'; count: number; where: 'above' | 'below' }
  | { kind: 'slider'; label: string | null; value: string; at: number | null; of: number | null }
  | { kind: 'choice'; options: { label: string; selected: boolean }[] }
  | {
      kind: 'field';
      label: string;
      required: boolean;
      value: string;
      /** `yesNo`: it is flipped; the others have a list of values, or are typed in. */
      holds: 'nothing' | 'yesNo' | 'value';
      focused: boolean;
      /** Whether its list of values is open; null for a field without one. */
      expanded: boolean | null;
    }
  | { kind: 'fieldOption'; label: string; checked: boolean; focused: boolean };

/**
 * Whether the panel is worked with keys rather than answered: a list, a form or
 * a slider, or one Dash can't read well enough to say what its keys do.
 */
export const isKeyed = ({ fidelity, input }: Panel): boolean =>
  fidelity === 'plain' || !(['number', 'confirm', 'text'] as const).some((k) => k === input.kind);

/** What a list of options is filtered by now; null for a panel that isn't one that can be searched. */
export function searchedFor({ input, items, isPrompt }: Panel): string | null {
  if (isPrompt || input.kind !== 'number') return null;
  return items.find((item) => item.kind === 'search')?.value ?? null;
}

/** Whether a list's search opens with whatever is typed, not with a key of its own. */
export const isSearchedByTyping = (panel: Panel): boolean =>
  searchedFor(panel) !== null && !panel.hints.some(({ does }) => does === 'search');

/** Whether `now` is the list `panel` is, whatever each is filtered to. */
export const isSameList = (panel: Panel, now: Panel): boolean =>
  searchedFor(panel) !== null && searchedFor(now) !== null && now.title === panel.title;

/** Whether `now` is `panel` on another of its tabs. */
export const hasSameTabs = (panel: Panel, now: Panel): boolean =>
  !panel.isPrompt &&
  panel.tabs.length > 0 &&
  now.title === panel.title &&
  JSON.stringify(now.tabs.map(({ name }) => name)) ===
    JSON.stringify(panel.tabs.map(({ name }) => name));

/**
 * How many a list holds, all of it seen; null for a panel that isn't a list of
 * things: those say something of each row, which an action among them doesn't.
 */
export function listed(panel: Panel): number | null {
  if (searchedFor(panel) !== '') return null;
  const { items } = panel;
  const rows = items.filter((item) => item.kind === 'option' && item.detail).length;
  const unseen = items.reduce((sum, item) => sum + (item.kind === 'more' ? item.count : 0), 0);
  const hasOthers = items.some((item) => item.kind === 'option' && !item.detail);
  return hasOthers ? null : rows + unseen;
}

/** Whether an answer to the panel can carry a note, as its hints say. */
export const takesNote = ({ hints }: Panel): boolean => hints.some(({ does }) => does === 'note');

const NAMED_KEYS: Readonly<Record<string, string>> = {
  esc: '\x1b',
  enter: '\r',
  space: ' ',
  tab: '\t',
  backspace: '\x7f',
  '↑': '\x1b[A',
  '↓': '\x1b[B',
  '→': '\x1b[C',
  '←': '\x1b[D',
  'shift+tab': '\x1b[Z',
};

function keyBytes(key: string): string | null {
  if (key in NAMED_KEYS) return NAMED_KEYS[key]!;
  const ctrl = /^ctrl\+([a-z])$/.exec(key)?.[1];
  if (ctrl) return String.fromCharCode(ctrl.charCodeAt(0) - 96);
  const alt = /^(?:opt|alt)\+(\S)$/.exec(key)?.[1];
  if (alt) return `\x1b${alt}`;
  return key.length === 1 ? key : null;
}

/**
 * What is left of a prompt whose editor closed: Claude Code draws only its
 * hints again (2.1.358), so its options are open but not on screen.
 */
export const isLeftByEditor = ({ hints, items }: Panel): boolean =>
  hints.some(({ does }) => does === 'edit') && !items.some(({ kind }) => kind === 'option');

/** The key presses a hint's chord names, `twice` counted; null for a key a terminal has no bytes for. */
export function chordBytes(chord: string): string[] | null {
  const twice = chord.endsWith(' twice');
  const keys = chord.replace(/ twice$/, '').split(' ');
  const bytes = keys.map(keyBytes);
  if (bytes.includes(null)) return null;
  const pressed = bytes as string[];
  return twice ? [...pressed, pressed.at(-1)!] : pressed;
}

/** The chords a hint offers for one action: `↑/↓` is two. */
const chordsIn = ({ chord }: Hint): string[] =>
  chord === '/' ? [chord] : chord.split('/').filter((key) => chordBytes(key) !== null);

/** The keys of a slider beside the options, which its own line names and no hint does. */
const sliderHints = ({ hints, items }: Panel): Hint[] =>
  items.some(({ kind }) => kind === 'slider') && !hints.some((hint) => hint.chord.includes('←'))
    ? [{ chord: '←/→', action: 'adjust', does: 'adjust' }]
    : [];

/** Each hint as one button's worth: a chord and what it does. */
export const hintedChords = (panel: Panel): Hint[] =>
  [...sliderHints(panel), ...panel.hints].flatMap((hint) =>
    chordsIn(hint).map((chord) => ({ ...hint, chord })),
  );

/** Whether the person may press `chord` on the panel: any on one worked with keys, elsewhere only what it hints at. */
export const takesChord = (panel: Panel, chord: string): boolean =>
  isKeyed(panel) || hintedChords(panel).some((hint) => hint.chord === chord);
