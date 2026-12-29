/** A mod's pane is only lines to Dash: what stands in it is found in them. */

/** The pane's last line, a button of Claude Code's own that closes it. */
export const CLOSE_PANE = 'close panel';

const BUTTON = /\[ (\S(?:.*?\S)?) \]/g;

/** Names a button on whatever screen it is by then. */
export interface PaneButton {
  label: string;
  /** Which one, of those that read the same. */
  nth: number;
}

/** A button and where in the lines it starts, which is where the cursor is while it has the keyboard. */
export interface PlacedButton extends PaneButton {
  line: number;
  x: number;
}

/** The buttons in a pane's lines, the one that closes it last. */
export function paneButtons(lines: readonly string[]): PlacedButton[] {
  const last = lines.length - 1;
  const found = lines.flatMap((text, line) =>
    line === last && text === CLOSE_PANE
      ? [{ label: CLOSE_PANE, line, x: 0 }]
      : [...text.matchAll(BUTTON)].map(({ 1: label = '', index: x }) => ({ label, line, x })),
  );
  return found.map((button, i) => ({
    ...button,
    nth: found.slice(0, i).filter(({ label }) => label === button.label).length,
  }));
}
