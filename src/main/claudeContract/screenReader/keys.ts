/** What a session shown as a conversation takes from its terminal, and how its message box says it took it. */

export const ENTER = '\r';
export const ESCAPE = '\x1b';
export const TAB = '\t';
export const CLEAR_LINE = '\x15';
export const CLEAR_REST = '\x0b';
export const BACKSPACE = '\x7f';
export const SHIFT_TAB = '\x1b[Z';
export const UP = '\x1b[A';

/** Text as one paste, whose line breaks submit nothing. */
export const asPaste = (text: string): string => `\x1b[200~${text}\x1b[201~`;

/** What stands in the box for a long paste, spaces left out. */
export const PLACEHOLDER = /^\[Pastedtext#\d+(?:\+(\d+)lines?)?\]/;
/** And for a picture. */
export const IMAGE = /\[Image#\d+\]/g;
