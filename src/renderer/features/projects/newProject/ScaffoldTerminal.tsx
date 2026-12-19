import React, { useCallback, useRef } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { bus, ipc } from '@renderer/platform';
import { scaffoldPtyId } from '@shared/ptyIds';
import { getTerminalFont } from '@renderer/features/terminal';

interface ScaffoldTerminalProps {
  sessionId: string;
  methodId: string;
  url: string;
  parentDir: string;
  onExit: (exitCode: number, resultPath: string | null) => void;
}

/**
 * Run a template's scaffold in an xterm on `host`: its PTY's output in, the
 * keys typed out, sized to the host. Returns what kills the generator and
 * frees the terminal.
 */
function runScaffold(host: HTMLElement, s: ScaffoldTerminalProps): () => void {
  const { sessionId } = s;
  const id = scaffoldPtyId(sessionId);
  const term = new Terminal({
    fontSize: 12,
    fontFamily: getTerminalFont(),
    convertEol: true,
    cursorBlink: true,
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.open(host);
  fit.fit();

  const offData = bus.on(`pty:data:${id}`, (data) => term.write(data));
  const offExit = bus.on('scaffold:exit', (p) => {
    if (p.sessionId === sessionId) s.onExit(p.exitCode, p.resultPath);
  });
  const input = term.onData((data) => ipc().send('pty:input', { id, data }));
  const onResize = () => {
    fit.fit();
    ipc().send('pty:resize', { id, cols: term.cols, rows: term.rows });
  };
  window.addEventListener('resize', onResize);

  ipc().send('scaffold:start', {
    sessionId,
    methodId: s.methodId,
    url: s.url,
    parentDir: s.parentDir,
    cols: term.cols,
    rows: term.rows,
  });

  return () => {
    window.removeEventListener('resize', onResize);
    input.dispose();
    offData();
    offExit();
    void ipc().invoke('pty:kill', id);
    term.dispose();
  };
}

export function ScaffoldTerminal({
  sessionId,
  methodId,
  url,
  parentDir,
  onExit,
}: ScaffoldTerminalProps) {
  // The latest props, read when the session starts and when it exits.
  const latest = useRef({ methodId, url, parentDir, onExit });
  latest.current = { methodId, url, parentDir, onExit };

  // Started once per session, when the host mounts; the ref callback's
  // cleanup (React 19) stops it.
  const host = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el) return;
      return runScaffold(el, {
        ...latest.current,
        sessionId,
        // The exit reads the props of its own time, not the start's.
        onExit: (code, path) => latest.current.onExit(code, path),
      });
    },
    [sessionId],
  );

  return <div ref={host} className="h-55 w-full rounded-lg overflow-hidden bg-well" />;
}
