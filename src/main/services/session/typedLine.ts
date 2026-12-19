/*
 * The line a person is typing into an agent PTY, read from its keystrokes:
 * enough to tell a slash command they submitted by hand. Only what the input
 * says for certain is kept: a key that moves the cursor or edits the line in
 * ways the keystrokes don't show (an arrow, Ctrl+U, a TUI shortcut) drops
 * the line, so a command is missed rather than one invented.
 */

/** Longer than any command looked for; a longer line is prose, not one. */
const MAX_LINE = 256;

// A bracketed paste's markers frame the pasted text, which stays.
// eslint-disable-next-line no-control-regex
const PASTE_MARKS = /\x1b\[20[01]~/g;
// Any other escape sequence: `ESC [` and its parameters, `ESC O` and a key, or ESC and one character.
// eslint-disable-next-line no-control-regex
const ESCAPE = /^\x1b(?:\[[0-9;?]*[ -/]*[@-~]|O.|.)?/s;

/** The line typed so far and the lines `data` submitted, from `line` before it. */
export function typedLines(line: string, data: string): { line: string; submitted: string[] } {
  const submitted: string[] = [];
  const text = data.replace(PASTE_MARKS, '');
  let current = line;
  let at = 0;
  while (at < text.length) {
    const escape = ESCAPE.exec(text.slice(at));
    if (escape) {
      current = '';
      at += escape[0].length;
      continue;
    }
    const ch = text.charAt(at);
    at += 1;
    if (ch === '\r' || ch === '\n') {
      submitted.push(current);
      current = '';
    } else if (ch === '\x7f' || ch === '\b') {
      current = current.slice(0, -1);
    } else if (ch < ' ' && ch !== '\t') {
      current = '';
    } else {
      current = (current + ch).slice(0, MAX_LINE);
    }
  }
  return { line: current, submitted };
}

/** Whether a submitted line is Claude Code's remote-control command (`/remote-control` or its `/rc`). */
export function isRemoteControlCommand(line: string): boolean {
  return /^\/(?:remote-control|rc)(?:\s|$)/.test(line.trim());
}
