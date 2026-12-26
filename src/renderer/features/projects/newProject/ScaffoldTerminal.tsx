import { useRef } from 'react';
import { bus, ipc } from '@renderer/platform';
import { scaffoldPtyId } from '@shared/ptyIds';
import { CommandTerminal } from '@renderer/features/terminal/views';

interface ScaffoldTerminalProps {
  sessionId: string;
  methodId: string;
  url: string;
  parentDir: string;
  onExit: (exitCode: number, resultPath: string | null) => void;
}

/** A template's interactive generator, in the wizard. */
export function ScaffoldTerminal({ sessionId, onExit, ...source }: ScaffoldTerminalProps) {
  // The exit reads the handler of its own time, not the start's.
  const latest = useRef(onExit);
  latest.current = onExit;
  return (
    <CommandTerminal
      ptyId={scaffoldPtyId(sessionId)}
      start={(size) => ipc().send('scaffold:start', { sessionId, ...source, ...size })}
      onStarting={() =>
        bus.on('scaffold:exit', (p) => {
          if (p.sessionId === sessionId) latest.current(p.exitCode, p.resultPath);
        })
      }
    />
  );
}
