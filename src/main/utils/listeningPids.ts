import { execFile } from 'child_process';

/**
 * The pids in `netstat -ano` output with a TCP socket listening on `port`.
 * A listener is told by its foreign address (`0.0.0.0:0`, `[::]:0`), not by
 * the state column, which Windows translates (LISTENING, ABHÖREN, …).
 */
export function netstatListeners(stdout: string, port: number): number[] {
  const pids = new Set<number>();
  for (const line of stdout.split(/\r?\n/)) {
    const cols = line.trim().split(/\s+/);
    if (cols[0] !== 'TCP' || cols.length < 5) continue;
    const local = cols[1]!;
    const foreign = cols[2]!;
    if (!local.endsWith(`:${port}`) || !foreign.endsWith(':0')) continue;
    const pid = Number(cols[cols.length - 1]);
    if (Number.isInteger(pid) && pid > 0) pids.add(pid);
  }
  return [...pids];
}

/** The pids listening on a TCP port; none when nothing listens or the tool is missing. */
export function listeningPids(port: number): Promise<number[]> {
  const win = process.platform === 'win32';
  return new Promise((resolve) => {
    // `-sTCP:LISTEN`: without it lsof also names every client connected to
    // the port (a browser on the dev server), which a stop would then kill.
    const [file, args]: [string, string[]] = win
      ? ['netstat', ['-ano']]
      : ['lsof', ['-ti', `tcp:${port}`, '-sTCP:LISTEN']];
    execFile(file, args, { windowsHide: true }, (err, stdout) => {
      // lsof exits 1 when nothing listens.
      if (err) return resolve([]);
      if (win) return resolve(netstatListeners(String(stdout), port));
      resolve(
        String(stdout)
          .split('\n')
          .map((l) => parseInt(l.trim(), 10))
          .filter((n) => Number.isInteger(n) && n > 0),
      );
    });
  });
}
