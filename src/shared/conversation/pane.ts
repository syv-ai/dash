/** A mod's pane is only lines to Dash: what stands in it is found in them. */

/** The pane's last line, a button of Claude Code's own that closes it. */
export const CLOSE_PANE = 'close panel';

const BUTTON = /\[ (\S(?:.*?\S)?) \]/g;

/** A press as the person made it: on the pane they saw, on which of its buttons (`paneButtons`). */
export interface PanePress {
  lines: readonly string[];
  at: number;
}

interface PaneButton {
  label: string;
  /** Where in the lines it starts, which is where the cursor is while it has the keyboard. */
  line: number;
  x: number;
}

/** The buttons in a pane's lines, the one that closes it last. */
export function paneButtons(lines: readonly string[]): PaneButton[] {
  const last = lines.length - 1;
  return lines.flatMap((text, line) =>
    line === last && text === CLOSE_PANE
      ? [{ label: CLOSE_PANE, line, x: 0 }]
      : [...text.matchAll(BUTTON)].map(({ 1: label = '', index: x }) => ({ label, line, x })),
  );
}

/** What a button's line says beside its buttons. */
export const besideButtons = (text: string): string =>
  text.replace(BUTTON, ' ').replace(/\s+/g, ' ').trim();

const isSame = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((text, i) => text === b[i]);

/** Whether two readings have the same first line and the same buttons, each on the same line of text, in the same order. */
export function hasSameButtons(a: readonly string[], b: readonly string[]): boolean {
  const told = (lines: readonly string[]) => [
    lines[0] ?? '',
    ...paneButtons(lines).map(({ line }) => lines[line]!),
  ];
  return isSame(told(a), told(b));
}

/**
 * Whether `now` is still what the person saw: the same buttons, and the same words
 * on every other line. A number or a bar may have moved on, as a clock's does.
 */
export function isPaneSeen(seen: readonly string[], now: readonly string[]): boolean {
  const words = (lines: readonly string[]) =>
    lines.map((text) => text.replace(/[^\p{L}]+/gu, ' ').trim());
  return hasSameButtons(seen, now) && isSame(words(seen), words(now));
}
