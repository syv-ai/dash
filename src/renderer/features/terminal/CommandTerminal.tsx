import { useCallback, useRef } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { bus, ipc, type Unsubscribe } from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';
import { getTerminalFont } from './engine/terminalFonts';
import { resolveTheme } from './engine/terminalThemes';

interface CommandTerminalProps {
  /** The PTY main runs the command in. One terminal per id: another id is another run. */
  ptyId: string;
  /** Have main start the command, once the terminal has its size. */
  start: (size: { cols: number; rows: number }) => void;
  /** Subscribe to what says it ended, before it starts. */
  onStarting: () => Unsubscribe;
}

/**
 * Run the command in an xterm on `host`: its PTY's output in, the keys typed
 * out, sized to the host. Returns what kills it and frees the terminal.
 */
function runCommand(host: HTMLElement, { ptyId, start, onStarting }: CommandTerminalProps) {
  const isDark = document.documentElement.classList.contains('dark');
  const theme = resolveTheme(useSettings.getState().terminalTheme, isDark);
  host.style.setProperty('--swatch', theme.background ?? '');
  const term = new Terminal({
    theme,
    fontSize: 12,
    fontFamily: getTerminalFont(),
    convertEol: true,
    cursorBlink: true,
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.open(host);
  fit.fit();

  const offData = bus.on(`pty:data:${ptyId}`, (data) => term.write(data));
  const offEnd = onStarting();
  const input = term.onData((data) => ipc().send('pty:input', { id: ptyId, data }));
  const onResize = () => {
    fit.fit();
    ipc().send('pty:resize', { id: ptyId, cols: term.cols, rows: term.rows });
  };
  window.addEventListener('resize', onResize);
  start({ cols: term.cols, rows: term.rows });

  return () => {
    window.removeEventListener('resize', onResize);
    input.dispose();
    offData();
    offEnd();
    void ipc().invoke('pty:kill', ptyId);
    term.dispose();
  };
}

/** A small terminal in a dialog for one interactive command, which ends with it. */
export function CommandTerminal({ ptyId, start, onStarting }: CommandTerminalProps) {
  // The latest props, read when the command starts.
  const latest = useRef({ start, onStarting });
  latest.current = { start, onStarting };

  // Started once per id, when the host mounts; the ref callback's cleanup
  // (React 19) stops it.
  const host = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el) return;
      return runCommand(el, { ...latest.current, ptyId });
    },
    [ptyId],
  );

  return (
    <div
      ref={host}
      className="terminal-container h-55 w-full overflow-hidden rounded-lg bg-(--swatch)"
    />
  );
}
