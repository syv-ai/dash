import type { WizardChannel } from './WizardChannel';
import { caught } from '@shared/caught';
import type {
  ExitReason,
  PortsChoice,
  PortsShow,
  PortsViewToMain,
} from '@shared/portsWizardProtocol';

export interface WizardIo {
  channel: WizardChannel;
  /** Called once at the end of teardown with the exit reason, or null when torn
   *  down without one; the host closes up and decides whether to suppress a restart. */
  onTeardown(reason: ExitReason | null): void;
}

/** Base lifecycle for a ports wizard flow, one instance per run: the envelope
 *  (choices, exit and its screen, teardown) and its timers and cleanups;
 *  subclasses own the other screens and side effects. taskId/projectId are
 *  fixed at construction, so a task switch can't retarget a flow mid-run. */
export abstract class WizardOrchestrator {
  private tornDown = false;
  private exitReason: ExitReason | null = null;
  private timers = new Map<string, NodeJS.Timeout>();
  private cleanups: Array<() => void> = [];

  constructor(
    protected readonly taskId: string,
    protected readonly projectId: string,
    private readonly io: WizardIo,
  ) {}

  async start(): Promise<void> {
    this.onCleanup(this.io.channel.onMessage((m) => void this.handleMessage(m)));
    this.onCleanup(this.io.channel.onClose(() => void this.teardown()));
    await this.onStart();
  }

  /** Sets the flow up and shows its first screen. */
  protected abstract onStart(): Promise<void>;

  protected abstract onChoice(msg: PortsChoice): Promise<void>;

  private async handleMessage(m: PortsViewToMain): Promise<void> {
    if (m.type === 'choice') {
      await this.onChoice(m);
      return;
    }
    await this.teardown();
  }

  protected async show(msg: PortsShow): Promise<void> {
    try {
      await this.io.channel.send(msg);
    } catch {
      // The channel may already be closed; teardown handles cleanup.
    }
  }

  protected async progress(text: string): Promise<void> {
    try {
      await this.io.channel.send({ type: 'progress', text });
    } catch {
      // The channel may already be closed.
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

  /** Shows the exit screen, then tears down with `reason`. */
  protected async exit(reason: ExitReason, errorMessage?: string): Promise<void> {
    this.exitReason = reason;
    await this.show({ type: 'show', screen: 'exit', props: { reason, errorMessage } });
    await this.teardown();
  }

  async teardown(): Promise<void> {
    // Idempotent — channel close and exit-message paths both land here.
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
    // Shut the toast down gracefully before closing the channel, so its
    // final screen isn't cut off mid-render.
    try {
      await this.io.channel.send({ type: 'shutdown' });
      await new Promise((resolve) => setTimeout(resolve, 200));
    } catch (err) {
      // The toast is already gone — fall through to unconditional close.
      caught('wizard.shutdown', err);
    }
    try {
      await this.io.channel.close();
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
