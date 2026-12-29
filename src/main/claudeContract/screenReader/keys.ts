/** What a session shown as a conversation takes from its terminal. */

export const ENTER = '\r';
export const ESCAPE = '\x1b';
export const TAB = '\t';
export const CLEAR_LINE = '\x15';
export const CLEAR_REST = '\x0b';
export const BACKSPACE = '\x7f';
export const SHIFT_TAB = '\x1b[Z';
/** Ctrl+X Tab: gives a mod's pane the keyboard, and the message box again from there. */
export const PANE_FOCUS = '\x18\t';
export const UP = '\x1b[A';

/** Text as one paste, whose line breaks submit nothing. */
export const asPaste = (text: string): string => `\x1b[200~${text}\x1b[201~`;
