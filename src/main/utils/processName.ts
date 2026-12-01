import { execFile } from 'child_process';
import * as path from 'path';

/** The image name in `tasklist /fo csv /nh` output (`"node.exe","5120",…`); null when no task matched. */
export function tasklistImage(stdout: string): string | null {
  const match = /^"([^"]+)"/m.exec(stdout.trim());
  return match ? match[1]! : null;
}

/** A process's executable name (`node`, `com.docker.backend`); null when it's gone or unreadable. */
export function processName(pid: number): Promise<string | null> {
  const win = process.platform === 'win32';
  const [file, args]: [string, string[]] = win
    ? ['tasklist', ['/fi', `PID eq ${pid}`, '/fo', 'csv', '/nh']]
    : ['ps', ['-o', 'comm=', '-p', String(pid)]];
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true }, (err, stdout) => {
      if (err) return resolve(null);
      const out = String(stdout);
      // macOS's ps prints the executable's whole path.
      const name = win ? tasklistImage(out) : path.basename(out.trim());
      resolve(name || null);
    });
  });
}
