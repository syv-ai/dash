import type { Compose, Frame } from '@main/claudeContract/screenReader';
import type { IpcErrorCode } from '@shared/ipcResponse';
import { isKeyed, type Panel } from '@shared/panel';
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
  /** What the screen shows once it has stopped changing. */
  read(): Promise<Frame>;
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

const ENTER = '\r';
const ESCAPE = '\x1b';
const TAB = '\t';
const CLEAR_LINE = '\x15';
const CLEAR_REST = '\x0b';
const BACKSPACE = '\x7f';
const SHIFT_TAB = '\x1b[Z';
/** Reads to wait through for a change; each one waits for the screen to settle. */
const TRIES = 40;
/** One press clears a line, or a line break. */
const MAX_CLEARS = 120;

/** A paste over 800 characters or two line breaks goes to Claude as something pasted, not as said by the person. */
const PIECE = /(?:[^\n]{0,80}\n){0,2}[^\n]{1,200}|\n{1,2}/gu;
/** What still fits the screen, which has to show it before it is sent; more goes in as one paste. */
const TYPED_MAX = { lines: 50, characters: 6_000 };

const PASTED = /\[(?:Pasted text|Image) #\d+/;

declare const proof: unique symbol;
/** Given out by `shown` alone, for a screen that passed its check. */
type Proof = { [proof]: true };

/** The first screen that passes `test`, and the right to press Enter on it; null when none does in time. */
async function shown<F extends Frame>(
  terminal: SessionTerminal,
  test: (frame: Frame) => frame is F,
): Promise<{ frame: F; proof: Proof } | null> {
  for (let i = 0; i < TRIES; i++) {
    const frame = await terminal.read();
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
export const inked = (text: string) => text.replace(/\s+/g, '');

const paste = (text: string) => `\x1b[200~${text}\x1b[201~`;

/** The keys for `text` as the person's own words. Only ever pasted: a bare line break could answer a prompt that opens meanwhile. */
function typing(text: string): string {
  const isLong = text.length > TYPED_MAX.characters || text.split('\n').length > TYPED_MAX.lines;
  return isLong ? paste(text) : (text.match(PIECE) ?? []).map(paste).join('');
}

/** Whether the message box holds `text`: as typed but for how its lines wrap, or as a long paste's placeholder. */
const holds = (text: string) => {
  const wanted = inked(text);
  return (frame: Frame): frame is Compose => {
    if (frame.kind !== 'compose') return false;
    const typed = `${frame.shell ? '!' : ''}${frame.draft}`;
    // With what is past the cursor too: which column that is on depends on how wide an emoji is taken to be.
    const isWhole = [typed, typed + frame.ahead].some((text) => inked(text) === wanted);
    return isWhole || PASTED.test(frame.draft);
  };
};

/** Sends `text` as the person's message; mid-turn Claude Code queues it. */
export async function sendMessage(terminal: SessionTerminal, text: string): Promise<void> {
  await clearBox(terminal);
  terminal.write(typing(text));
  const typed = await shown(terminal, holds(text));
  if (!typed) {
    await leaveNothingTyped(terminal);
    throw new InputRefused('NOT_TAKEN');
  }
  // A box with other text in it was not sent: Enter also completes a name that is suggested.
  const isTaken = (frame: Frame) => frame.kind === 'panel' || frame.draft === '';
  if (!(await submit(terminal, typed.proof, isTaken))) await giveUp(terminal);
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
  if (panel.fidelity === 'plain' || now.fidelity === 'plain') {
    return panel.fidelity === now.fidelity && sameLines(panel, now);
  }
  if (isKeyed(panel)) return true;
  return !isKeyed(now) && JSON.stringify(now.items) === JSON.stringify(panel.items);
}

/** Whether a frame is still the panel the person answered. */
const isSamePanel = (panel: Panel, frame: Frame): frame is Frame & { kind: 'panel' } =>
  frame.kind === 'panel' && isSamePrompt(panel, frame.panel);

/** What stands on the panel's own answer line, for a panel that has one; a text line isn't that. */
const typedOn = ({ input }: Panel): string | null =>
  input.kind === 'number' || input.kind === 'confirm' ? input.typed : null;

/** The options to pick by their keys (`1`, `y`), with a note where the panel takes one. */
export interface Answer {
  keys: string[];
  note?: string;
}

/** Answers the prompt `panel`, if it is still the one on screen. */
export async function answerPrompt(
  terminal: SessionTerminal,
  panel: Panel,
  { keys, note }: Answer,
): Promise<void> {
  const before = await terminal.read();
  if (!isSamePanel(panel, before) || typedOn(before.panel) === null) {
    throw new InputRefused('STALE');
  }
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
  if (!picked) return giveUp(terminal);
  if (note) {
    terminal.write(TAB);
    if (!(await shown(terminal, isEntering('')))) return giveUp(terminal);
    picked = await typeEntry(terminal, note);
    if (!picked) return giveUp(terminal);
  }
  await submitAnswer(terminal, picked);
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
