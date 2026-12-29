import { execFile } from 'child_process';

/**
 * Every TCP socket in `netstat -ano` output that listens, by its process.
 * A listener is told by its foreign address (`0.0.0.0:0`, `[::]:0`), not by
 * the state column, which Windows translates (LISTENING, ABHÖREN, …).
 */
export function netstatListeners(stdout: string): [pid: number, address: string][] {
  return stdout.split(/\r?\n/).flatMap((line): [number, string][] => {
    const cols = line.trim().split(/\s+/);
    if (cols[0] !== 'TCP' || cols.length < 5 || !cols[2]!.endsWith(':0')) return [];
    const pid = Number(cols.at(-1));
    return Number.isInteger(pid) && pid > 0 ? [[pid, cols[1]!]] : [];
  });
}

const netstatPids = (stdout: string, port: number): number[] => [
  ...new Set(
    netstatListeners(stdout).flatMap(([pid, at]) => (at.endsWith(`:${port}`) ? [pid] : [])),
  ),
];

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
      if (win) return resolve(netstatPids(String(stdout), port));
      resolve(
        String(stdout)
          .split('\n')
          .map((l) => parseInt(l.trim(), 10))
          .filter((n) => Number.isInteger(n) && n > 0),
      );
    });
  });
}
