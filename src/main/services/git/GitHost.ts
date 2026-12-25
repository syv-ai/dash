import { app, utilityProcess } from 'electron';
import * as path from 'path';
import { telemetryService } from '@main/services/telemetry';
import { IpcError } from '@main/utils/errors';
import { caught, ExpectedError } from '@shared/caught';
import { gitEnv } from './gitEnv';
import { gitReplyOutput, runGitRequest, type GitReply, type GitRequest } from './gitRun';

/** execFile's own default. */
const DEFAULT_MAX_BUFFER = 1024 * 1024;

/** The code of a run the git host lost: git never answered, so a caller must not read it as git's. */
export const GIT_HOST_LOST = 'EGITHOST';

/** Hosts in a row that exit before answering once, after which git stays in-process for the run. */
const FAILED_STARTS_LIMIT = 2;

export interface GitExecOptions {
  cwd: string;
  timeout: number;
  maxBuffer?: number;
  /** One run at a time on it: a newer run kills this one, which throws `SUPERSEDED`. */
  lane?: string;
}

/** What GitHost needs of a utility process. */
export interface GitHostChild {
  postMessage(message: { id: number; request: GitRequest }): void;
  on(event: 'message', listener: (message: { id: number; reply: GitReply }) => void): unknown;
  once(event: 'exit', listener: (code: number) => void): unknown;
  kill(): boolean;
}

const forkGitHostProcess = (): GitHostChild =>
  utilityProcess.fork(path.join(__dirname, 'gitHostProcess.js'), [], { serviceName: 'Dash git' });

/** Where a utility process can start: Electron's main, once ready (not the tests). */
const canHost = () => process.type === 'browser' && app.isReady();

/** The code of a run Dash's own quit cut off: lost too, but no fault. */
const CUT_BY_QUIT = 'ABORT_ERR';

/** Whether `error` is a run the git host lost, rather than git's own failure. */
export function isGitHostLost(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === GIT_HOST_LOST || code === CUT_BY_QUIT;
}

/**
 * Runs git in a utility process of its own. A spawn blocks the calling
 * thread for the whole fork, about 4 ms from Dash's main process (1 ms from a
 * small one), and a task switch spawns dozens of gits, each one delaying every
 * other IPC answer; from here main only posts a message. Git runs in-process
 * where a utility process can't start (outside Electron's main, before the
 * app is ready), after quit, and for the rest of the run once hosts keep
 * dying before they answer: slower beats every git failing.
 *
 * @internal exported for its tests; the app uses `gitHost`.
 */
export class GitHost {
  private child: GitHostChild | null = null;
  private readonly pending = new Map<number, (reply: GitReply) => void>();
  private nextId = 0;
  private closed = false;
  private failedStarts = 0;

  constructor(
    private readonly fork: () => GitHostChild = forkGitHostProcess,
    private readonly hostable: () => boolean = canHost,
    /** Called once, as git gives up on its host for the run. */
    private readonly onFallback: () => void = () => telemetryService.capture('git_host_abandoned'),
    /** Whether Dash is quitting: a signal to its process group ends the host before `dispose`. */
    private readonly isQuitting: () => boolean = () => telemetryService.isEnding(),
  ) {}

  /** Run git like `execFile`: its output, or the error `gitReplyOutput` throws. */
  async exec(args: string[], opts: GitExecOptions): Promise<{ stdout: string; stderr: string }> {
    const request: GitRequest = {
      args,
      cwd: opts.cwd,
      timeout: opts.timeout,
      maxBuffer: opts.maxBuffer ?? DEFAULT_MAX_BUFFER,
      // The environment at call time, as an in-process execFile reads it:
      // boot's background shell read can widen PATH after the host started.
      // A copy, as Electron can't clone process.env itself.
      env: gitEnv(),
      ...(opts.lane === undefined ? {} : { lane: opts.lane }),
    };
    const reply = await this.run(request);
    if (reply.failure?.code === GIT_HOST_LOST) {
      const lost = new ExpectedError(reply.failure.message);
      throw Object.assign(lost, { code: GIT_HOST_LOST, stdout: '', stderr: '' });
    }
    if (reply.failure?.superseded) throw new IpcError('A newer run replaced it', 'SUPERSEDED');
    return gitReplyOutput(reply, args);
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

  private host(): GitHostChild | null {
    if (this.closed || this.failedStarts >= FAILED_STARTS_LIMIT || !this.hostable()) return null;
    return (this.child ??= this.start());
  }

  private start(): GitHostChild {
    const child = this.fork();
    let answered = false;
    child.on('message', ({ id, reply }) => {
      answered = true;
      this.failedStarts = 0;
      this.pending.get(id)?.(reply);
      this.pending.delete(id);
    });
    // Every run still pending was this child's: a host that dies fails them,
    // and the next run starts another.
    child.once('exit', (code) => {
      if (this.child === child) this.child = null;
      const isCutByQuit = this.closed || this.isQuitting();
      // One fault, told here: the runs it takes with it only fail with its code.
      if (!isCutByQuit) caught('gitHost.exit', new Error(`the git host exited (${code})`));
      if (!answered && !isCutByQuit && ++this.failedStarts === FAILED_STARTS_LIMIT) {
        console.info(`[git] the git host exits before answering (${code}); git runs in main`);
        this.onFallback();
      }
      const failure = {
        message: `git host exited (${code})`,
        code: isCutByQuit ? CUT_BY_QUIT : GIT_HOST_LOST,
      };
      for (const resolve of this.pending.values()) resolve({ stdout: '', stderr: '', failure });
      this.pending.clear();
    });
    return child;
  }
}

export const gitHost = new GitHost();
