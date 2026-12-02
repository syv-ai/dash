import type { Os } from '@renderer/lib';
import { macShellKeySequence, type ShellKeyEvent } from './shellKeys';

export interface TerminalKeyEvent extends ShellKeyEvent {
  type: string;
  code: string;
}

/** What the terminal knows at the key that changes what it does. */
export interface TerminalKeyContext {
  /** A drawer shell, not an agent pane. */
  shellOnly: boolean;
  hasSelection: boolean;
  /** A find bar is wired to the pane. */
  canFind: boolean;
}

/**
 * What a key in the terminal does. `pass`: xterm handles it. `bubble`: xterm
 * ignores it and it reaches the window. The rest are taken: `input` writes
 * `data` to the PTY; `copy` copies the selection, or with `explicit` the last
 * one when xterm dropped it, and passes when there is none.
 */
export type TerminalKeyAction =
  | { kind: 'pass' }
  | { kind: 'bubble' }
  | { kind: 'input'; data: string }
  | { kind: 'copy'; explicit: boolean }
  | { kind: 'paste' }
  | { kind: 'selectAll' }
  | { kind: 'find' };

const PASS: TerminalKeyAction = { kind: 'pass' };
const input = (data: string): TerminalKeyAction => ({ kind: 'input', data });

/** The terminal's own shortcuts: macOS's on Cmd, Linux's and Windows' on Ctrl+Shift. */
export function terminalKeyAction(
  e: TerminalKeyEvent,
  os: Os,
  ctx: TerminalKeyContext,
): TerminalKeyAction {
  if (e.type !== 'keydown') return PASS;
  const isMac = os === 'darwin';

  // Drawer shell: Option/Cmd+arrows move by word / to line ends, as in
  // Terminal.app. Agent panes keep xterm's encoding for Claude Code.
  if (isMac && ctx.shellOnly) {
    const seq = macShellKeySequence(e);
    if (seq) return input(seq);
  }

  // The physical key (e.code), so a layout where Ctrl+Shift+C reports another
  // e.key still copies.
  const isKeyC = e.code === 'KeyC';
  const isKeyV = e.code === 'KeyV';

  // Ctrl+C copies when there is a selection, as in native terminals, and is
  // SIGINT otherwise.
  const isExplicitCopy =
    (isMac && e.metaKey && isKeyC && !e.ctrlKey) || (!isMac && e.ctrlKey && e.shiftKey && isKeyC);
  const isPlainCtrlC = e.ctrlKey && !e.shiftKey && isKeyC && ctx.hasSelection;
  if (isExplicitCopy || isPlainCtrlC) return { kind: 'copy', explicit: isExplicitCopy };

  if (
    (isMac && e.metaKey && isKeyV && !e.ctrlKey) ||
    (!isMac && e.ctrlKey && e.shiftKey && isKeyV)
  ) {
    return { kind: 'paste' };
  }

  // xterm binds Cmd+A itself on macOS; taking it here too stops Electron's
  // Edit menu from also running its selectAll role.
  if (
    e.code === 'KeyA' &&
    !e.altKey &&
    ((isMac && e.metaKey && !e.ctrlKey && !e.shiftKey) ||
      (!isMac && e.ctrlKey && e.shiftKey && !e.metaKey))
  ) {
    return { kind: 'selectAll' };
  }

  // Taken here so it fires while the terminal owns focus.
  if (
    ctx.canFind &&
    e.code === 'KeyF' &&
    !e.shiftKey &&
    !e.altKey &&
    ((isMac && e.metaKey && !e.ctrlKey) || (!isMac && e.ctrlKey && !e.metaKey))
  ) {
    return { kind: 'find' };
  }

  // Ctrl+Tab cycles tasks, on the window's listener.
  if (e.ctrlKey && !e.metaKey && !e.altKey && e.key === 'Tab') return { kind: 'bubble' };

  // Shift+Enter is Ctrl+J: a newline in Claude Code's prompt.
  if (e.key === 'Enter' && e.shiftKey) return input('\x0A');

  if (e.metaKey && e.key === 'ArrowLeft') return input('\x01'); // beginning-of-line
  if (e.metaKey && e.key === 'ArrowRight') return input('\x05'); // end-of-line
  if (e.metaKey && e.key === 'Backspace') return input('\x15'); // kill line

  return PASS;
}
