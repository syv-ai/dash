import { app, utilityProcess, type UtilityProcess } from 'electron';
import * as path from 'path';
import { gitReplyOutput, runGitRequest, type GitReply, type GitRequest } from './gitRun';

/** execFile's own default. */
const DEFAULT_MAX_BUFFER = 1024 * 1024;

export interface GitExecOptions {
  cwd: string;
  timeout: number;
  maxBuffer?: number;
}

/**
 * Runs git in a utility process of its own. A spawn blocks the calling
 * thread for the whole fork, about 4 ms from Dash's main process (1 ms from a
 * small one), and a task switch spawns dozens of gits, each one delaying every
 * other IPC answer; from here main only posts a message. Git runs in-process
 * where a utility process can't start: outside Electron's main (the tests),
 * before the app is ready, and after quit.
 */
class GitHost {
  private child: UtilityProcess | null = null;
  private readonly pending = new Map<number, (reply: GitReply) => void>();
  private nextId = 0;
  private closed = false;

  /** Run git like `execFile`: its output, or the error execFile rejects with. */
  async exec(args: string[], opts: GitExecOptions): Promise<{ stdout: string; stderr: string }> {
    const request: GitRequest = {
      args,
      cwd: opts.cwd,
      timeout: opts.timeout,
      maxBuffer: opts.maxBuffer ?? DEFAULT_MAX_BUFFER,
      // The environment at call time, as an in-process execFile reads it:
      // boot's background shell read can widen PATH after the host started.
      // A copy, as Electron can't clone process.env itself.
      env: { ...process.env },
    };
    return gitReplyOutput(await this.run(request));
  }

  /** Stop the host; git runs in-process from here on. */
  dispose(): void {
    this.closed = true;
    this.child?.kill();
    this.child = null;
  }

  private run(request: GitRequest): Promise<GitReply> {
    const child = this.host();
    if (!child) return runGitRequest(request);
    const id = this.nextId++;
    return new Promise((resolve) => {
      child.postMessage({ id, request });
      this.pending.set(id, resolve);
    });
  }

  private host(): UtilityProcess | null {
    if (this.closed || process.type !== 'browser' || !app.isReady()) return null;
    return (this.child ??= this.fork());
  }

  private fork(): UtilityProcess {
    const child = utilityProcess.fork(path.join(__dirname, 'gitHostProcess.js'), [], {
      serviceName: 'Dash git',
    });
    child.on('message', ({ id, reply }: { id: number; reply: GitReply }) => {
      this.pending.get(id)?.(reply);
      this.pending.delete(id);
    });
    // Every run still pending was this child's: a host that dies fails them,
    // and the next run starts another.
    child.once('exit', (code) => {
      if (this.child === child) this.child = null;
      const failure = { message: `git host exited (${code})` };
      for (const resolve of this.pending.values()) resolve({ stdout: '', stderr: '', failure });
      this.pending.clear();
    });
    return child;
  }
}

export const gitHost = new GitHost();
