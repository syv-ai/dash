import type { PortsMainToView, PortsViewToMain } from '@shared/portsWizardProtocol';

/**
 * Transport between a WizardOrchestrator and its view, a persistent toast in
 * the renderer; tests drive a flow through their own.
 */
export interface WizardChannel {
  send(msg: PortsMainToView): Promise<void>;
  close(): Promise<void>;
  onMessage(cb: (m: PortsViewToMain) => void): () => void;
  onClose(cb: () => void): () => void;
}

/**
 * IPC-backed channel: `send` pushes wizard state (show/progress/shutdown) to the
 * renderer's toast controller; the host calls `receive` when the renderer sends
 * a choice/exit back. One channel per active wizard, keyed by task in the host.
 */
export class IpcWizardChannel implements WizardChannel {
  private messageHandlers = new Set<(m: PortsViewToMain) => void>();
  private closeHandlers = new Set<() => void>();
  private closed = false;

  constructor(private readonly deliver: (msg: PortsMainToView) => void) {}

  async send(msg: PortsMainToView): Promise<void> {
    if (this.closed) return;
    this.deliver(msg);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    for (const cb of this.closeHandlers) cb();
  }

  onMessage(cb: (m: PortsViewToMain) => void): () => void {
    this.messageHandlers.add(cb);
    return () => this.messageHandlers.delete(cb);
  }

  onClose(cb: () => void): () => void {
    this.closeHandlers.add(cb);
    return () => this.closeHandlers.delete(cb);
  }

  /** Feed a renderer-originated message (choice/exit) into the orchestrator. */
  receive(msg: PortsViewToMain): void {
    if (this.closed) return;
    for (const cb of this.messageHandlers) cb(msg);
  }
}
