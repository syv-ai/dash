import { UNSPACED_IMAGE, UNSPACED_PASTE } from '@main/claudeContract/placeholders';
import {
  asPaste,
  BACKSPACE,
  CLEAR_LINE,
  CLEAR_REST,
  ENTER,
  ESCAPE,
  PANE_FOCUS,
  SHIFT_TAB,
  TAB,
  UP,
  type Compose,
  type Frame,
  type Pane,
  type PanelFrame,
} from '@main/claudeContract/screenReader';
import type { IpcErrorCode } from '@shared/ipcResponse';
import { withoutControlChars } from '@shared/controlText';
import { partsOf, type Message } from '@shared/message';
import {
  chordBytes,
  isKeyed,
  isSearchedByTyping,
  searchedFor,
  type Panel,
} from '@shared/conversation/panel';
import { indexOfStop, nameOf, stopsIn, type StopName } from '@shared/conversation/keyedStops';
import { hasSameButtons, isPaneSeen, paneButtons, type PanePress } from '@shared/conversation/pane';
import { IpcError } from '@main/utils/errors';
import { hasSameTabNames, isSameList, isSamePrompt } from './samePanel';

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
  STALE: { code: 'STALE', words: 'Claude Code no longer shows this.' },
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

/** Takes what is left in the message box out of it. A prompt that waited behind the text opens as it goes. */
export async function leaveBoxEmpty(terminal: SessionTerminal): Promise<void> {
  try {
    await clearBox(terminal);
  } catch (err) {
    if (!(err instanceof InputRefused && err.reason === 'PROMPT_OPEN')) throw err;
  }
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

/** Whether a frame is still the panel the person answered. */
const isSamePanel = (panel: Panel, frame: Frame): frame is PanelFrame =>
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
    (frame): frame is PanelFrame =>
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
      (frame): frame is PanelFrame => isSamePanel(panel, frame) && typedOn(frame.panel) === wanted,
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
  const isOnOptions = (frame: Frame): frame is PanelFrame =>
    isSamePanel(panel, frame) && !frame.panel.onTabs;
  if (!(await shown(terminal, isOnOptions))) throw new InputRefused('NOT_TAKEN');
}

/** Whether a list's own search has the keyboard, with `text` in it. */
const isSearching =
  (panel: Panel, text: string) =>
  (frame: Frame): frame is PanelFrame =>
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
  const isBack = (frame: Frame): frame is PanelFrame =>
    frame.kind === 'panel' && isSameList(panel, frame.panel);
  if (!(await shown(terminal, isBack))) throw new InputRefused('NOT_TAKEN');
}

/** Goes to the panel's tab of that name, one arrow at a time. */
export async function showTab(
  terminal: SessionTerminal,
  panel: Panel,
  name: string,
): Promise<void> {
  const to = panel.tabs.findIndex((tab) => tab.name === name);
  /** Which tab is shown, while it is still that panel; -1 for none. */
  const shownTab = (frame: Frame) =>
    frame.kind === 'panel' && hasSameTabNames(panel, frame.panel)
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
type Entered = { frame: PanelFrame; proof: Proof };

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
  (frame: Frame): frame is PanelFrame =>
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

/**
 * Presses an arrow key until the keyboard is where `read` says it is to go, looking
 * after each where that went: keys counted from an older screen would end up on another item.
 */
async function moveTo(
  terminal: SessionTerminal,
  panel: Panel,
  arrows: readonly [back: string, on: string],
  /** Where the keyboard is, where it is to go, and whether it got one step on from there; null where that isn't on screen. */
  read: (now: Panel) => { at: number; to: number; isStep: (then: Panel) => boolean } | null,
): Promise<void> {
  let frame = await terminal.read();
  for (;;) {
    const place = isSamePanel(panel, frame) ? read(frame.panel) : null;
    if (!place) throw new InputRefused('STALE');
    const { at, to, isStep } = place;
    if (at === to) return;
    terminal.write(chordBytes(arrows[to > at ? 1 : 0])![0]!);
    const isNext = (now: Frame): now is PanelFrame => isSamePanel(panel, now) && isStep(now.panel);
    const next = await shown(terminal, isNext, { soon: true });
    if (!next) throw new InputRefused('NOT_TAKEN');
    frame = next.frame;
  }
}

/** Goes to the panel's item of that name, and presses `keys` only once the keyboard is on it. */
export async function pressOnItem(
  terminal: SessionTerminal,
  panel: Panel,
  item: StopName,
  keys: string[],
): Promise<void> {
  await moveTo(terminal, panel, ['↑', '↓'], (now) => {
    const { stops, at } = stopsIn(now);
    const to = indexOfStop(stops, item);
    if (to < 0) return null;
    // From a list's search, ↓ goes to a row; which one shows then.
    if (at === null) return { at: -1, to, isStep: (then) => stopsIn(then).at !== null };
    const next = stops[at + Math.sign(to - at)]!;
    const name = nameOf(stops, next);
    const isStep = (then: Panel) => {
      const { stops: all, at: on } = stopsIn(then);
      return on !== null && on === indexOfStop(all, name);
    };
    return { at, to, isStep };
  });
  if (item.kind === 'choice') await moveTo(terminal, panel, ['←', '→'], buttonsOf(item.label));
  for (const key of keys) terminal.write(key);
}

/** Which of a panel's buttons has the keyboard, on the way to the one that says `label`. */
const buttonsOf = (label: string) => (now: Panel) => {
  const selectedIn = (panel: Panel) => {
    const { stops, at } = stopsIn(panel);
    const stop = at === null ? undefined : stops[at];
    const options = stop?.kind === 'choice' ? stop.options : [];
    return { options, at: options.findIndex(({ selected }) => selected) };
  };
  const { options, at } = selectedIn(now);
  const to = options.findIndex((option) => option.label === label);
  if (at < 0 || to < 0) return null;
  const isStep = (then: Panel) => selectedIn(then).at === at + Math.sign(to - at);
  return { at, to, isStep };
};

/** Moves the panel's slider to its `to`th value. */
export async function slideTo(terminal: SessionTerminal, panel: Panel, to: number): Promise<void> {
  const valueIn = ({ items }: Panel) => items.find((item) => item.kind === 'slider') ?? null;
  await moveTo(terminal, panel, ['←', '→'], (now) => {
    const { at = null, of = null } = valueIn(now) ?? {};
    if (at === null || of === null || to > of) return null;
    return { at, to, isStep: (then) => valueIn(then)?.at === at + Math.sign(to - at) };
  });
}

/** Goes on to the next permission mode. */
export async function cycleMode(terminal: SessionTerminal): Promise<void> {
  if ((await terminal.read()).kind !== 'compose') throw new InputRefused('PROMPT_OPEN');
  terminal.write(SHIFT_TAB);
}

/** How long a press looks for its button: a pane that never stands still would hold up what the person does next. */
const PRESS_MS = 4000;
/** The same for the keyboard to show in the pane: it never does where the pane had it and gave it away. */
const ENTERED_MS = 2000;
/** How long the first stop is watched before it is trusted. */
const SETTLED_MS = 300;

/**
 * Presses a button of a mod's pane, by Tab from one to the next, and gives the
 * message box the keyboard back. Refused where the pane isn't the one the person
 * saw, or changes on the way so that the button may be another's. No key is
 * written again because nothing showed: the first may only be late, and with two
 * under way Enter would land somewhere else than the screen says.
 */
export async function pressInPane(terminal: SessionTerminal, press: PanePress): Promise<void> {
  const first = await terminal.read({ soon: true });
  if (first.kind !== 'compose') throw new InputRefused('PROMPT_OPEN');
  if (!first.pane || !isPaneSeen(press.lines, first.pane.lines)) throw new InputRefused('STALE');
  // Text in the box keeps the keyboard.
  if (first.draft) await clearBox(terminal);
  try {
    await tabTo(terminal, first.pane, press.at);
    terminal.write(ENTER);
  } finally {
    const after = await terminal.read();
    if (after.kind === 'compose' && after.pane?.cursor) terminal.write(PANE_FOCUS);
    // A Tab in the box takes what it suggests.
    else if (after.kind === 'compose' && after.draft) await leaveBoxEmpty(terminal);
  }
}

/** What in the pane has the keyboard. */
interface Stop {
  /** Its place among the buttons; -1 for anything else. */
  button: number;
  line: number;
  x: number;
  /** How many lines the pane has. */
  of: number;
}

function stopIn({ lines, cursor }: Pane): Stop | null {
  if (!cursor) return null;
  const { line, x } = cursor;
  const button = paneButtons(lines).findIndex((b) => b.line === line && b.x === x);
  return { button, line, x, of: lines.length };
}

/** Whether a key moved the keyboard: a line more in the pane moves what is no button as well. */
function hasMoved(was: Stop | null, now: Stop | null): boolean {
  if (!was || !now) return was !== now;
  if (was.button >= 0 || now.button >= 0) return was.button !== now.button;
  return was.of === now.of && (was.line !== now.line || was.x !== now.x);
}

/** Goes to the button at that place, a key at a time, each once the last is seen to have moved the keyboard. */
async function tabTo(terminal: SessionTerminal, pane: Pane, button: number): Promise<void> {
  const until = Date.now() + PRESS_MS;
  let stop = stopIn(pane);
  /** Whether the keyboard moved by then; at least one look. */
  const moves = async (by: number): Promise<boolean> => {
    do {
      const frame = await terminal.read({ soon: true });
      if (frame.kind !== 'compose') throw new InputRefused('PROMPT_OPEN');
      if (!frame.pane || !hasSameButtons(pane.lines, frame.pane.lines)) {
        throw new InputRefused('STALE');
      }
      const now = stopIn(frame.pane);
      if (hasMoved(stop, now)) {
        stop = now;
        return true;
      }
    } while (Date.now() < by);
    return false;
  };
  const press = async (key: string, by: number) => {
    terminal.write(key);
    if (!(await moves(by))) throw new InputRefused('NOT_TAKEN');
  };

  const isInPane = () => stop !== null;
  const isThere = () => stop?.button === button;

  if (isInPane()) await press(PANE_FOCUS, until);
  if (isInPane()) throw new InputRefused('NOT_TAKEN');
  terminal.write(PANE_FOCUS);
  // Shows only where the pane has a stop of its own to start at.
  if (!(await moves(0))) {
    await press(TAB, Date.now() + ENTERED_MS);
    // That start may show this late, with the Tab still to come: a look can end at the first draw.
    const settledBy = Date.now() + SETTLED_MS;
    while (Date.now() < settledBy) await moves(settledBy);
  }
  while (!isThere()) {
    if (Date.now() >= until) throw new InputRefused('NOT_TAKEN');
    await press(TAB, until);
  }
}

/** Stops the turn that runs; nothing when none does, as Escape would then do something else. */
export async function interruptTurn(terminal: SessionTerminal): Promise<void> {
  const frame = await terminal.read();
  if (frame.kind === 'compose' && frame.busy) terminal.write(ESCAPE);
}
