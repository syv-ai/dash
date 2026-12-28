import { UNSPACED_IMAGE, UNSPACED_PASTE } from '@main/claudeContract/placeholders';
import {
  asPaste,
  BACKSPACE,
  CLEAR_LINE,
  CLEAR_REST,
  ENTER,
  ESCAPE,
  SHIFT_TAB,
  TAB,
  UP,
  type Compose,
  type Frame,
} from '@main/claudeContract/screenReader';
import type { AnswerOutcome } from '@shared/conversation/dock';
import type { IpcErrorCode } from '@shared/ipcResponse';
import { withoutControlChars } from '@shared/controlText';
import { partsOf, type Message } from '@shared/message';
import {
  chordBytes,
  isKeyed,
  isSameList,
  isSearchedByTyping,
  searchedFor,
  type Panel,
} from '@shared/conversation/panel';
import { IpcError } from '@main/utils/errors';

/*
 * Typing into a session for the person. Claude Code takes keys wherever its
 * focus is by then, so an answer typed as its prompt closes would go out as a
 * message, and a message typed as one opens would answer it. So nothing is
 * remembered: each step reads the screen, and Enter is only written on a screen
 * that shows the keys where they were meant to go.
 */

/** A session's screen and keys. */
export interface SessionTerminal {
  /**
   * What the screen shows once it has stopped changing; `soon`, once the keys
   * just written show: for one that only turns a page, where a screen read
   * half drawn is read again and does no harm.
   */
  read(options?: { soon?: boolean }): Promise<Frame>;
  write(keys: string): void;
}

export type RefusalReason =
  /** A prompt or panel is open, so a message can't be sent. */
  | 'PROMPT_OPEN'
  /** The prompt answered is no longer the one on screen. */
  | 'STALE'
  /** The screen never showed the keys where they were meant to go; Enter was not written. */
  | 'NOT_TAKEN'
  /** No session is attached. */
  | 'GONE';

const REFUSALS: Record<RefusalReason, { code: IpcErrorCode; words: string }> = {
  PROMPT_OPEN: { code: 'PROMPT_OPEN', words: 'Answer what Claude asks first.' },
  STALE: { code: 'STALE', words: 'Claude Code no longer asks this.' },
  NOT_TAKEN: { code: 'NOT_TAKEN', words: "Claude Code didn't take that. Try again." },
  GONE: { code: 'UNAVAILABLE', words: "The session isn't attached." },
};

/** What was asked for was not done, and nothing was submitted; its message is for the person. */
export class InputRefused extends IpcError {
  constructor(readonly reason: RefusalReason) {
    super(REFUSALS[reason].words, REFUSALS[reason].code);
  }
}

/** Reads to wait through for a change; each one waits for the screen to settle. */
const TRIES = 40;
/** One press clears a line, or a line break. */
const MAX_CLEARS = 120;

/** A paste over 800 characters or two line breaks goes to Claude as something pasted, not as said by the person. */
const PIECE = /(?:[^\n]{0,80}\n){0,2}[^\n]{1,200}|\n{1,2}/gu;
/** What the person typed that still fits the screen, which has to show it before it is sent; more goes in as one paste. */
const TYPED_MAX = { lines: 50, characters: 6_000 };

declare const proof: unique symbol;
/** Given out by `shown` alone, for a screen that passed its check. */
type Proof = { [proof]: true };

/** The first screen that passes `test`, and the right to press Enter on it; null when none does in time. */
async function shown<F extends Frame>(
  terminal: SessionTerminal,
  test: (frame: Frame) => frame is F,
  options?: { soon?: boolean },
): Promise<{ frame: F; proof: Proof } | null> {
  for (let i = 0; i < TRIES; i++) {
    const frame = await terminal.read(options);
    if (test(frame)) return { frame, proof: {} as Proof };
  }
  return null;
}

/**
 * Presses Enter on a screen that passed its check, and waits for one that says
 * it was taken; false when none does. A session that goes away meanwhile had
 * taken it: calling that refused would have the person send it twice.
 */
async function submit(
  terminal: SessionTerminal,
  _proof: Proof,
  isTaken: (frame: Frame) => boolean,
): Promise<boolean> {
  terminal.write(ENTER);
  try {
    return !!(await shown(terminal, (frame): frame is Frame => isTaken(frame)));
  } catch (err) {
    if (err instanceof InputRefused && err.reason === 'GONE') return true;
    throw err;
  }
}

/** Empties the message box. Escape would do it too, but on an empty box it rewinds, and mid-turn it interrupts. */
async function clearBox(terminal: SessionTerminal): Promise<void> {
  let kept = '';
  for (let i = 0; i < MAX_CLEARS; i++) {
    const frame = await terminal.read();
    if (frame.kind !== 'compose') throw new InputRefused('PROMPT_OPEN');
    if (frame.draft === '' && !frame.shell) {
      // What stays past the cursor when cleared is a suggestion, not text.
      if (frame.ahead === kept) return;
      kept = frame.ahead;
      terminal.write(CLEAR_REST);
      continue;
    }
    // An empty box in shell mode leaves the mode with a backspace.
    terminal.write(frame.draft === '' ? BACKSPACE : CLEAR_LINE);
  }
  throw new InputRefused('NOT_TAKEN');
}

/** A text without what a screen's wrapping changes in it. */
const inked = (text: string) => text.replace(/\s+/g, '');

/** What goes into the box in one paste. Claude Code may show one `asOne` as a placeholder, and tells Claude of it as pasted. */
interface Piece {
  text: string;
  asOne: boolean;
}

/**
 * How `message` goes in: a stretch the person pasted as one paste, so Claude Code
 * marks it by its own rule, and what they typed in pieces too small for that.
 * A control character in either could end the paste around it.
 */
function piecesOf(message: Message): Piece[] {
  const parts = partsOf(message).map(({ text, isPasted }) => ({
    text: withoutControlChars(text),
    isPasted,
  }));
  const typed = parts.flatMap(({ text, isPasted }) => (isPasted ? [] : [text])).join('');
  const isLong = typed.length > TYPED_MAX.characters || typed.split('\n').length > TYPED_MAX.lines;
  return parts.flatMap(({ text, isPasted }): Piece[] =>
    isPasted || isLong
      ? [{ text, asOne: true }]
      : (text.match(PIECE) ?? []).map((piece) => ({ text: piece, asOne: false })),
  );
}

/** Only ever pasted: a bare line break could answer a prompt that opens meanwhile. */
const keysOf = (pieces: readonly Piece[]) => pieces.map(({ text }) => asPaste(text)).join('');

/** A line Claude Code takes for a picture, which it shows as `[Image #1]` ahead of the rest. */
const IMAGE_PATH = /^['"]?(?:[/~]|[a-z]:\\|file:).*\.(?:png|jpe?g|gif|webp)['"]?$/gim;

/** Whether `shown` is the pieces in order, each as its text or, of a paste as one, its placeholder. */
function isMadeOf(shown: string, pieces: readonly Piece[], isCounted: boolean): boolean {
  const [piece, ...rest] = pieces;
  if (!piece) return shown === '';
  const text = inked(piece.text);
  if (shown.startsWith(text) && isMadeOf(shown.slice(text.length), rest, isCounted)) return true;
  const placeholder = piece.asOne ? UNSPACED_PASTE.exec(shown) : null;
  if (!placeholder) return false;
  const breaks = piece.text.split('\n').length - 1;
  if (isCounted && Number(placeholder[1] ?? 0) !== breaks) return false;
  return isMadeOf(shown.slice(placeholder[0].length), rest, isCounted);
}

/**
 * Whether a box that holds `draft` holds `message`, whatever its wrapping.
 * `isCounted`: each placeholder also has its paste's number of line breaks, to
 * tell one message from another.
 */
export function showsMessage(draft: string, message: Message, { isCounted = false } = {}): boolean {
  const shown = inked(draft);
  const pieces = piecesOf(message);
  if (isMadeOf(shown, pieces, isCounted)) return true;
  const withoutImages = shown.replace(UNSPACED_IMAGE, '');
  if (withoutImages === shown) return false;
  const others = pieces.map(({ text, asOne }) => ({ text: text.replace(IMAGE_PATH, ''), asOne }));
  return isMadeOf(withoutImages, others, isCounted);
}

const holds =
  (message: Message) =>
  (frame: Frame): frame is Compose => {
    if (frame.kind !== 'compose') return false;
    const typed = `${frame.shell ? '!' : ''}${frame.draft}`;
    // With what is past the cursor too: which column that is on depends on how wide an emoji is taken to be.
    return [typed, typed + frame.ahead].some((draft) => showsMessage(draft, message));
  };

/** Sends the person's message; mid-turn Claude Code queues it. */
export async function sendMessage(terminal: SessionTerminal, message: Message): Promise<void> {
  await clearBox(terminal);
  terminal.write(keysOf(piecesOf(message)));
  const typed = await shown(terminal, holds(message));
  if (!typed) {
    await leaveNothingTyped(terminal);
    throw new InputRefused('NOT_TAKEN');
  }
  // A box with other text in it was not sent: Enter also completes a name that is suggested.
  const isTaken = (frame: Frame) => frame.kind === 'panel' || frame.draft === '';
  if (!(await submit(terminal, typed.proof, isTaken))) await giveUp(terminal);
}

/** Brings what is queued back into Claude Code's own box; nothing when nothing is, as the key would then recall a prompt. */
export async function takeBackQueued(terminal: SessionTerminal): Promise<void> {
  await clearBox(terminal);
  const frame = await terminal.read();
  if (frame.kind !== 'compose') throw new InputRefused('PROMPT_OPEN');
  if (!frame.queued) return;
  terminal.write(UP);
  const isBack = (now: Frame): now is Compose =>
    now.kind === 'compose' && (now.draft !== '' || !now.queued);
  if (!(await shown(terminal, isBack))) throw new InputRefused('NOT_TAKEN');
}

/** After a refusal: what was typed must not wait in the box for the next Enter. */
async function leaveNothingTyped(terminal: SessionTerminal): Promise<void> {
  const frame = await terminal.read();
  if (frame.kind === 'compose') return clearBox(terminal);
  if (typedOn(frame.panel)) await clearAnswer(terminal, frame.panel);
}

/** Empties a panel's answer line. */
async function clearAnswer(terminal: SessionTerminal, panel: Panel): Promise<void> {
  for (let i = 0; i < MAX_CLEARS; i++) {
    const frame = await terminal.read();
    if (!isSamePanel(panel, frame) || !typedOn(frame.panel)) return;
    terminal.write(BACKSPACE);
  }
}

/** Whether two panels Dash can't read have the same lines, but for the ones their cursors are on. */
const sameLines = (a: Panel, b: Panel): boolean =>
  a.raw.length === b.raw.length &&
  a.raw.every((line, i) => line === b.raw[i] || i === a.cursor || i === b.cursor);

/**
 * Whether `now` is still the panel `panel` was, whatever was typed on it since:
 * a key meant for one prompt must not land on the next, which often has the same
 * title. A list's rows change with each key, so its title names it.
 */
export function isSamePrompt(panel: Panel, now: Panel): boolean {
  if (now.title !== panel.title || now.from !== panel.from) return false;
  // What is said in a chat grows as it is answered.
  if (panel.chat && now.chat) return true;
  if (panel.fidelity === 'plain' || now.fidelity === 'plain') {
    return panel.fidelity === now.fidelity && sameLines(panel, now);
  }
  if (isKeyed(panel)) return true;
  return !isKeyed(now) && JSON.stringify(now.items) === JSON.stringify(panel.items);
}

/** An option's words without its value: "Theme: dark" is "Theme". */
const nameOf = (label: string) => label.split(': ')[0];

const optionsOf = ({ items }: Panel) =>
  items.flatMap((item) => (item.kind === 'option' ? [item] : []));

/** Whether `now` is a command's `panel`, left open by what was done in it: the same options, whichever is chosen or set by now. */
export function isStillOpen(panel: Panel, now: Panel): boolean {
  if (panel.isPrompt || now.isPrompt || now.title !== panel.title || now.from !== panel.from) {
    return false;
  }
  if (isKeyed(panel) !== isKeyed(now)) return false;
  if (isKeyed(panel) || panel.chat) return isSamePrompt(panel, now);
  const named = (from: Panel) => optionsOf(from).map(({ key, label }) => [key, nameOf(label)]);
  return optionsOf(now).length > 0 && JSON.stringify(named(now)) === JSON.stringify(named(panel));
}

/** What picking `keys` on `panel` came to, where `now` is it left open; null when the panel says so itself. */
export function outcomeOf(panel: Panel, keys: readonly string[], now: Panel): AnswerOutcome | null {
  if (panel.chat) return null;
  if (JSON.stringify(optionsOf(now)) !== JSON.stringify(optionsOf(panel))) return 'changed';
  if (JSON.stringify(now.items) !== JSON.stringify(panel.items)) return null;
  const picked = optionsOf(panel).filter(({ key }) => keys.includes(key));
  return picked.length > 0 && picked.every(({ selected }) => selected) ? 'already' : 'nothing';
}

/** Whether a frame is still the panel the person answered. */
const isSamePanel = (panel: Panel, frame: Frame): frame is Frame & { kind: 'panel' } =>
  frame.kind === 'panel' && isSamePrompt(panel, frame.panel);

/** What stands on the panel's own answer line, for a panel that has one; a text line isn't that. */
const typedOn = ({ input }: Panel): string | null =>
  input.kind === 'number' || input.kind === 'confirm' ? input.typed : null;

/**
 * The options to pick by their keys (`1`, `y`), with a note where the panel takes
 * one, or the person's own words where one of the options asks for them.
 */
export interface Answer {
  keys: string[];
  note?: string;
  own?: string;
}

/** Answers the prompt `panel`, if it is still the one on screen. */
export async function answerPrompt(
  terminal: SessionTerminal,
  panel: Panel,
  { keys, note, own }: Answer,
): Promise<void> {
  let picked = await typeKeys(terminal, panel, keys);
  if (note) {
    terminal.write(TAB);
    if (!(await shown(terminal, isEntering('')))) return giveUp(terminal);
    picked = (await typeEntry(terminal, note)) ?? (await giveUp(terminal));
  }
  await submitAnswer(terminal, picked);
  if (!own) return;
  // The same question, now with a line for the words.
  const asked = await shown(
    terminal,
    (frame): frame is Frame & { kind: 'panel' } =>
      frame.kind === 'panel' &&
      frame.panel.title === panel.title &&
      frame.panel.input.kind === 'text',
  );
  if (!asked) throw new InputRefused('NOT_TAKEN');
  await enterText(terminal, asked.frame.panel, own);
}

/** Types options' keys on the panel's answer line, which goes to the last of them, and submits nothing. */
async function typeKeys(terminal: SessionTerminal, panel: Panel, keys: string[]): Promise<Entered> {
  const before = await terminal.read();
  if (!isSamePanel(panel, before) || typedOn(before.panel) === null) {
    throw new InputRefused('STALE');
  }
  if (before.panel.onTabs) await leaveTabs(terminal, panel);
  await clearAnswer(terminal, panel);
  let picked: Entered | null = null;
  let typed = '';
  // One key at a time: several in one write are dropped.
  for (const key of keys.join(',')) {
    typed += key;
    const wanted = typed;
    terminal.write(key);
    picked = await shown(
      terminal,
      (frame): frame is Frame & { kind: 'panel' } =>
        isSamePanel(panel, frame) && typedOn(frame.panel) === wanted,
    );
    if (!picked) break;
  }
  return picked ?? giveUp(terminal);
}

/** Presses `keys` for one of the panel's options: Claude Code takes them for the one whose number is typed. */
export async function pressOnOption(
  terminal: SessionTerminal,
  panel: Panel,
  option: string,
  keys: string[],
): Promise<void> {
  await typeKeys(terminal, panel, [option]);
  for (const key of keys) terminal.write(key);
}

/** Goes from a panel's tabs to its options, where a number is taken. */
async function leaveTabs(terminal: SessionTerminal, panel: Panel): Promise<void> {
  for (const key of chordBytes('↓') ?? []) terminal.write(key);
  const isOnOptions = (frame: Frame): frame is Frame & { kind: 'panel' } =>
    isSamePanel(panel, frame) && !frame.panel.onTabs;
  if (!(await shown(terminal, isOnOptions))) throw new InputRefused('NOT_TAKEN');
}

/** Whether a list's own search has the keyboard, with `text` in it. */
const isSearching =
  (panel: Panel, text: string) =>
  (frame: Frame): frame is Frame & { kind: 'panel' } =>
    frame.kind === 'panel' &&
    frame.panel.title === panel.title &&
    frame.panel.items.some(
      (item) => item.kind === 'search' && item.focused && inked(item.value) === inked(text),
    );

/** Filters the list to `text`, and gives its options the keyboard back. */
export async function searchList(
  terminal: SessionTerminal,
  panel: Panel,
  text: string,
): Promise<void> {
  const before = await terminal.read();
  if (before.kind !== 'panel' || !isSameList(panel, before.panel)) throw new InputRefused('STALE');
  const was = searchedFor(before.panel) ?? '';
  // Any letter starts a new search in place of the last; the text itself could begin with a digit, which picks a row.
  const [key, opened] = isSearchedByTyping(panel) ? ['a', 'a'] : ['/', was];
  const steps = [
    [key, opened],
    ...(opened ? [[CLEAR_LINE, '']] : []),
    ...(text ? [[text, text]] : []),
  ];
  for (const [keys, then] of steps) {
    terminal.write(keys!);
    if (!(await shown(terminal, isSearching(panel, then!)))) throw new InputRefused('NOT_TAKEN');
  }
  terminal.write(ENTER);
  const isBack = (frame: Frame): frame is Frame & { kind: 'panel' } =>
    frame.kind === 'panel' && isSameList(panel, frame.panel);
  if (!(await shown(terminal, isBack))) throw new InputRefused('NOT_TAKEN');
}

/** Goes to the panel's tab of that name, one arrow at a time. */
export async function showTab(
  terminal: SessionTerminal,
  panel: Panel,
  name: string,
): Promise<void> {
  const names = panel.tabs.map((tab) => tab.name);
  const to = names.indexOf(name);
  /** Which tab is shown, while it is still that panel; -1 for none. */
  const shownTab = (frame: Frame) =>
    frame.kind === 'panel' &&
    JSON.stringify(frame.panel.tabs.map((t) => t.name)) === JSON.stringify(names)
      ? frame.panel.tabs.findIndex(({ selected }) => selected)
      : -1;
  let at = shownTab(await terminal.read());
  if (to < 0 || at < 0) throw new InputRefused('STALE');
  while (at !== to) {
    const next = at + Math.sign(to - at);
    terminal.write(chordBytes(next > at ? '→' : '←')![0]!);
    const isNext = (frame: Frame): frame is Frame => shownTab(frame) === next;
    if (!(await shown(terminal, isNext, { soon: true }))) throw new InputRefused('NOT_TAKEN');
    at = next;
  }
}

/** Submits `text` on the text line the panel has open. */
export async function enterText(
  terminal: SessionTerminal,
  panel: Panel,
  text: string,
): Promise<void> {
  const frame = await terminal.read();
  if (!isSamePanel(panel, frame) || frame.panel.input.kind !== 'text') {
    throw new InputRefused('STALE');
  }
  if (frame.panel.input.value) {
    terminal.write(CLEAR_LINE);
    if (!(await shown(terminal, isEntering('')))) throw new InputRefused('NOT_TAKEN');
  }
  const typed = await typeEntry(terminal, text);
  if (!typed) throw new InputRefused('NOT_TAKEN');
  await submitAnswer(terminal, typed);
}

const typeEntry = (terminal: SessionTerminal, text: string) => {
  terminal.write(text);
  return shown(terminal, isEntering(text));
};

async function giveUp(terminal: SessionTerminal): Promise<never> {
  await leaveNothingTyped(terminal);
  throw new InputRefused('NOT_TAKEN');
}

/** A panel's screen that shows the answer typed on it. */
type Entered = { frame: Frame & { kind: 'panel' }; proof: Proof };

const answerOn = ({ input }: Panel): string | null =>
  input.kind === 'text' ? input.value : 'typed' in input ? input.typed : null;

/** Submits what `entered` shows. A panel that keeps the answer didn't take it; the same one without it is the next. */
async function submitAnswer(terminal: SessionTerminal, { frame, proof }: Entered): Promise<void> {
  const isTaken = (now: Frame) =>
    !isSamePanel(frame.panel, now) || answerOn(now.panel) !== answerOn(frame.panel);
  if (!(await submit(terminal, proof, isTaken))) await giveUp(terminal);
}

/** Whether a panel's text line is open and holds `text`. */
const isEntering =
  (text: string) =>
  (frame: Frame): frame is Frame & { kind: 'panel' } =>
    frame.kind === 'panel' &&
    frame.panel.input.kind === 'text' &&
    inked(frame.panel.input.value) === inked(text);

/** Closes the prompt or panel on screen, if it is still `panel`. */
export async function cancelPanel(terminal: SessionTerminal, panel: Panel): Promise<void> {
  if (!isSamePanel(panel, await terminal.read())) throw new InputRefused('STALE');
  terminal.write(ESCAPE);
}

/** Presses the person's own keys on a panel, if it is still open and `takes` them as it is by then. */
export async function pressKeys(
  terminal: SessionTerminal,
  panel: Panel,
  keys: string[],
  takes: (panel: Panel) => boolean = isKeyed,
): Promise<void> {
  const frame = await terminal.read();
  if (!isSamePanel(panel, frame) || !takes(frame.panel)) {
    throw new InputRefused('STALE');
  }
  for (const key of keys) terminal.write(key);
}

/** Goes on to the next permission mode. */
export async function cycleMode(terminal: SessionTerminal): Promise<void> {
  if ((await terminal.read()).kind !== 'compose') throw new InputRefused('PROMPT_OPEN');
  terminal.write(SHIFT_TAB);
}

/** Stops the turn that runs; nothing when none does, as Escape would then do something else. */
export async function interruptTurn(terminal: SessionTerminal): Promise<void> {
  const frame = await terminal.read();
  if (frame.kind === 'compose' && frame.busy) terminal.write(ESCAPE);
}
