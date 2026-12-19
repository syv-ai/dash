/*
 * The prompt a person is typing into an agent PTY, read from its keystrokes:
 * enough to tell a slash command they submitted by hand. Only what the input
 * says for certain is kept: a key that moves the cursor or edits the prompt
 * in ways the keystrokes don't show (an arrow, Ctrl+U, a TUI shortcut) drops
 * it, so a command is missed rather than one invented. Enter (CR) submits; a
 * newline inside a bracketed paste, and Shift+Enter (Dash's terminal sends
 * LF for it), stay in the prompt, as Claude Code keeps them.
 */

/** Longer than any command looked for; a longer prompt is prose, not one. */
const MAX_LINE = 256;

const PASTE_START = '\x1b[200~';
const PASTE_END = '\x1b[201~';
// Any other escape sequence: `ESC [` and its parameters, `ESC O` and a key, or ESC and one character.
// eslint-disable-next-line no-control-regex
const ESCAPE = /^\x1b(?:\[[0-9;?]*[ -/]*[@-~]|O.|.)?/s;

/** The prompt typed so far, and whether a bracketed paste is still arriving. */
export interface Typing {
  line: string;
  pasting: boolean;
}

export const NO_TYPING: Typing = { line: '', pasting: false };

/** The typing after `data`, and the prompts it submitted. */
export function typedLines(typing: Typing, data: string): { typing: Typing; submitted: string[] } {
  const submitted: string[] = [];
  let { line, pasting } = typing;
  const add = (text: string) => (line = (line + text).slice(0, MAX_LINE));
  let at = 0;
  while (at < data.length) {
    if (data.startsWith(PASTE_START, at) || data.startsWith(PASTE_END, at)) {
      pasting = data.startsWith(PASTE_START, at);
      at += PASTE_START.length;
      continue;
    }
    const escape = ESCAPE.exec(data.slice(at));
    if (escape) {
      line = '';
      at += escape[0].length;
      continue;
    }
    const ch = data.charAt(at);
    at += 1;
    if (ch === '\r' && !pasting) {
      submitted.push(line);
      line = '';
    } else if (ch === '\r' || ch === '\n') {
      add('\n');
    } else if (ch === '\x7f' || ch === '\b') {
      line = line.slice(0, -1);
    } else if (ch < ' ' && ch !== '\t') {
      line = '';
    } else {
      add(ch);
    }
  }
  return { typing: { line, pasting }, submitted };
}

/** Whether a submitted prompt is Claude Code's remote-control command
 *  (`/remote-control` or its `/rc`), alone on its line. */
export function isRemoteControlCommand(prompt: string): boolean {
  return /^\/(?:remote-control|rc)(?:[ \t][^\n]*)?$/.test(prompt.trim());
}
