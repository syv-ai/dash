// Grace window for a signalled child to flush and exit before we force SIGKILL.
const GRACEFUL_KILL_TIMEOUT_MS = 3000;

export type EndSignal = 'SIGHUP' | 'SIGTERM';

type KillableProc = {
  kill: (signal?: string) => void;
  onExit: (listener: (e: { exitCode: number; signal?: number }) => void) => {
    dispose: () => void;
  };
};

/**
 * The signal to send a node-pty process, or none. node-pty on Windows throws
 * "Signals not supported on windows." for any signal (synchronously when the
 * terminal is ready, uncaught in a deferred call otherwise) and closes the
 * ConPTY on a bare `kill()`, which ends the process tree; there is no
 * graceful step to escalate from.
 */
export function ptySignal(
  signal: EndSignal | 'SIGKILL',
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  return platform === 'win32' ? undefined : signal;
}

/**
 * `signal`, then SIGKILL past the grace window; resolves once the process is
 * gone. Shells and services get the window for their exit hooks; an agent PTY
 * is only an attach client, so the session's transcript never depends on it.
 */
export function gracefulKillProc(
  proc: KillableProc,
  signal: EndSignal,
  timeoutMs = GRACEFUL_KILL_TIMEOUT_MS,
  platform: NodeJS.Platform = process.platform,
): Promise<void> {
  return new Promise<void>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let disposable: { dispose: () => void } | null = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try {
        disposable?.dispose();
      } catch {
        // listener already gone
      }
      resolve();
    };
    try {
      disposable = proc.onExit(() => finish());
    } catch {
      // proc doesn't expose onExit (already disposed) — rely on the timer/catch.
    }
    timer = setTimeout(() => {
      // Windows: the bare kill() below was already final (ptySignal), so the
      // timer only stops waiting on an exit event that may never come.
      if (platform !== 'win32') {
        try {
          proc.kill(ptySignal('SIGKILL', platform));
        } catch {
          // already dead
        }
      }
      finish();
    }, timeoutMs);
    try {
      proc.kill(ptySignal(signal, platform));
    } catch {
      // already dead — nothing to wait for
      finish();
    }
  });
}
