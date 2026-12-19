/*
 * Dash decides when a terminal's cursor blinks (`CursorBlink`), but a program
 * can ask for blinking itself, and xterm's renderers obey the program before
 * the `cursorBlink` option: DECSCUSR (`CSI 1|3|5 SP q`, which vi-mode prompts
 * send at every prompt) and att610 (`CSI ? 12 h`). Those requests are turned
 * steady; the cursor's shape is still the program's.
 */
import { plainParams } from './mouseModeFilter';

/** att610: the cursor-blink private mode. */
const BLINK_MODE = 12;

/**
 * The steady DECSCUSR param to send in place of `params`, or null to let it
 * through: a blinking shape (1, 3, 5, or none, which means 1) becomes the same
 * shape steady (2, 4, 6); 0 (the user's default) and steady ones pass.
 */
export function steadyCursorStyle(params: readonly (number | number[])[]): number | null {
  const [style = 1] = plainParams(params) ?? [0];
  return style % 2 === 1 && style <= 5 ? style + 1 : null;
}

/**
 * The DECSET (`CSI ? … h`) to send in place of `params` without att610, or
 * null when it doesn't set it: `[]` when 12 was all it set.
 */
export function withoutBlinkMode(params: readonly (number | number[])[]): number[] | null {
  const modes = plainParams(params);
  if (!modes?.includes(BLINK_MODE)) return null;
  return modes.filter((m) => m !== BLINK_MODE);
}
