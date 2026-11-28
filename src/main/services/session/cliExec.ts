import { execFile } from 'child_process';

export interface CliExecOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeout: number;
  signal?: AbortSignal;
}

/** A failed run, with what it printed; `killed` when its timeout ended it. */
export type CliExecError = Error & { stdout?: string; stderr?: string; killed?: boolean };

/**
 * Run a CLI and collect its output, ending it on `timeout` or `signal`. On
 * Windows the CLI runs as `cmd.exe /c claude.cmd …`, and Node's own kill ends
 * only cmd.exe: claude would run on and could still make a job nobody
 * records. So there the whole tree goes, with `taskkill /T /F`, while cmd.exe
 * is still alive to root it (Node is never given the timeout or signal).
 */
export function execCli(
  file: string,
  args: string[],
  opts: CliExecOptions,
): Promise<{ stdout: string; stderr: string }> {
  const killsTree = process.platform === 'win32';
  return new Promise((resolve, reject) => {
    let timedOut = false;
    let release = () => {};
    const child = execFile(
      file,
      args,
      {
        cwd: opts.cwd,
        env: opts.env,
        maxBuffer: 8 * 1024 * 1024,
        windowsHide: true,
        ...(killsTree ? {} : { timeout: opts.timeout, signal: opts.signal }),
      },
      (err, stdout, stderr) => {
        release();
        if (!err) return resolve({ stdout: String(stdout), stderr: String(stderr) });
        const failed = err as CliExecError;
        failed.stdout = String(stdout);
        failed.stderr = String(stderr);
        if (timedOut) failed.killed = true;
        reject(failed);
      },
    );
    if (!killsTree) return;
    const killTree = () => {
      if (child.pid === undefined) return;
      execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {
        // Best effort: the tree may already be gone.
      });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killTree();
    }, opts.timeout);
    const onAbort = () => killTree();
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    release = () => {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
    };
    if (opts.signal?.aborted) onAbort();
  });
}
