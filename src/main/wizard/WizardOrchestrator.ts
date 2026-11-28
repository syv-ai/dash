import type { WizardChannel } from './WizardChannel';
import type { MainToTui, TuiToMain } from '../../shared/tuiProtocol';

export interface WizardIo<Show, Choice> {
  socket: WizardChannel<TuiToMain<Choice>, MainToTui<Show>>;
  /** Called once at the end of teardown with the exit reason, or null when torn
   *  down without one; the host closes up and decides whether to suppress a respawn. */
  onTeardown(reason: string | null): void;
}

/** Base lifecycle for a wizard flow, one instance per run: the envelope (ready,
 *  choices, exit and teardown) and its timers and cleanups; subclasses own the
 *  screens and side effects. taskId/projectId are fixed at construction, so a
 *  task switch can't retarget a flow mid-run. */
export abstract class WizardOrchestrator<
  Show extends { type: 'show' },
  Choice extends { type: 'choice' },
> {
  private readyHandled = false;
  private tornDown = false;
  private exitReason: string | null = null;
  private timers = new Map<string, NodeJS.Timeout>();
  private cleanups: Array<() => void> = [];

  constructor(
    protected readonly taskId: string,
    protected readonly projectId: string,
    private readonly io: WizardIo<Show, Choice>,
  ) {}

  async start(): Promise<void> {
    this.onCleanup(this.io.socket.onMessage((m) => void this.handleMessage(m)));
    this.onCleanup(this.io.socket.onClose(() => void this.teardown()));
    await this.onStart();
  }

  protected async onStart(): Promise<void> {
    /* default: nothing */
  }

  protected abstract onReady(): Promise<void>;

  protected abstract onChoice(msg: Choice): Promise<void>;

  /** The feature's exit screen for exit(); shown before teardown. */
  protected abstract exitScreen(reason: string, errorMessage?: string): Show;

  private async handleMessage(m: TuiToMain<Choice>): Promise<void> {
    const type = (m as { type?: string }).type;
    if (type === 'ready') {
      // A second 'ready' must not reset the flow or stack a second timeout.
      if (this.readyHandled) return;
      this.readyHandled = true;
      await this.onReady();
      return;
    }
    if (type === 'choice') {
      await this.onChoice(m as Choice);
      return;
    }
    if (type === 'exit' || type === 'error') {
      await this.teardown();
    }
  }

  protected async show(msg: Show): Promise<void> {
    try {
      await this.io.socket.send(msg);
    } catch {
      // Socket may already be closed; teardown handles cleanup.
    }
  }

  protected async progress(text: string): Promise<void> {
    try {
      await this.io.socket.send({ type: 'progress', text } as MainToTui<Show>);
    } catch {
      // Socket may already be closed.
    }
  }

  protected setTimer(key: string, ms: number, fn: () => void): void {
    this.clearTimer(key);
    this.timers.set(key, setTimeout(fn, ms));
  }

  protected clearTimer(key: string): void {
    const t = this.timers.get(key);
    if (t) clearTimeout(t);
    this.timers.delete(key);
  }

  protected onCleanup(fn: () => void): void {
    this.cleanups.push(fn);
  }

  protected async exit(reason: string, errorMessage?: string): Promise<void> {
    this.exitReason = reason;
    await this.show(this.exitScreen(reason, errorMessage));
    await this.teardown();
  }

  async teardown(): Promise<void> {
    // Idempotent — socket close and exit-message paths both land here.
    if (this.tornDown) return;
    this.tornDown = true;
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    for (const fn of this.cleanups) {
      try {
        fn();
      } catch {
        // Cleanup must not break teardown.
      }
    }
    // Shut the other end down gracefully before closing the channel, so its
    // final screen isn't cut off mid-render.
    try {
      await this.io.socket.send({ type: 'shutdown' } as MainToTui<Show>);
      await new Promise((resolve) => setTimeout(resolve, 200));
    } catch {
      // Side-car already gone — fall through to unconditional close.
    }
    try {
      await this.io.socket.close();
    } catch {
      // Already closed.
    }
    try {
      this.io.onTeardown(this.exitReason);
    } catch {
      // Host cleanup must not break teardown.
    }
  }
}
