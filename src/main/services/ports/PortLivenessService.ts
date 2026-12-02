import * as net from 'net';
import { broadcast } from '@main/utils/broadcast';
import type { PortLiveness, PortLivenessUpdate } from '@shared/ports';

const POLL_INTERVAL_MS = 2000;
const CONNECT_TIMEOUT_MS = 200;

/** Who keeps a task watched: the ports panel, or a control-API lease. */
type WatchOwner = 'renderer' | 'api';

interface WatchEntry {
  ports: number[];
  states: Map<number, PortLiveness>;
  timer: NodeJS.Timeout;
  owners: Set<WatchOwner>;
  /** Ends the API's lease (unwatches as 'api'); refreshed by each leaseTask. */
  leaseTimer?: NodeJS.Timeout;
}

/**
 * Probes each watched task's ports by a 200 ms TCP connect to 127.0.0.1: it
 * succeeds once anything listens, the panel's "is it up?"; anything else is
 * `down`. One timer per task, so adding or removing one doesn't shift the
 * others' probe phase. Probing stops when the last owner lets go: the
 * renderer's unwatch must not cancel an API lease, nor the lease's expiry the
 * renderer's watch.
 */
class PortLivenessService {
  private watches = new Map<string, WatchEntry>();

  /** Start (or refresh) a task's polling; ports still present keep their state,
   *  so a config edit doesn't flicker the dot through 'unknown'. */
  watchTask(taskId: string, ports: number[], owner: WatchOwner = 'renderer'): void {
    const previous = this.watches.get(taskId);
    if (previous) clearInterval(previous.timer);

    const states = new Map<number, PortLiveness>();
    for (const p of ports) {
      const prior = previous?.states.get(p);
      states.set(p, prior ?? 'unknown');
    }

    if (ports.length === 0) {
      if (previous?.leaseTimer) clearTimeout(previous.leaseTimer);
      this.watches.delete(taskId);
      this.broadcast({ taskId, results: {} });
      return;
    }

    const probe = () => {
      void this.probeAll(taskId);
    };
    const timer = setInterval(probe, POLL_INTERVAL_MS);
    timer.unref?.();
    const owners = new Set(previous?.owners);
    owners.add(owner);
    this.watches.set(taskId, { ports, states, timer, owners, leaseTimer: previous?.leaseTimer });

    // At once, or the panel sits on 'unknown' for two seconds.
    probe();
  }

  /** Watch for the control API for `ms`; each call restarts the lease. */
  leaseTask(taskId: string, ports: number[], ms: number): void {
    this.watchTask(taskId, ports, 'api');
    const entry = this.watches.get(taskId);
    if (!entry) return;
    if (entry.leaseTimer) clearTimeout(entry.leaseTimer);
    entry.leaseTimer = setTimeout(() => this.unwatchTask(taskId, 'api'), ms);
    entry.leaseTimer.unref?.();
  }

  /** Drop `owner`'s hold on the task; probing stops once nobody holds it. */
  unwatchTask(taskId: string, owner: WatchOwner = 'renderer'): void {
    const entry = this.watches.get(taskId);
    if (!entry) return;
    entry.owners.delete(owner);
    if (owner === 'api' && entry.leaseTimer) {
      clearTimeout(entry.leaseTimer);
      entry.leaseTimer = undefined;
    }
    if (entry.owners.size === 0) this.forgetTask(taskId);
  }

  /** Stop watching the task whoever holds it (task delete). */
  forgetTask(taskId: string): void {
    const entry = this.watches.get(taskId);
    if (!entry) return;
    clearInterval(entry.timer);
    if (entry.leaseTimer) clearTimeout(entry.leaseTimer);
    this.watches.delete(taskId);
  }

  getStates(taskId: string): Record<number, PortLiveness> {
    const entry = this.watches.get(taskId);
    if (!entry) return {};
    return Object.fromEntries(entry.states);
  }

  clearAll(): void {
    for (const entry of this.watches.values()) {
      clearInterval(entry.timer);
      if (entry.leaseTimer) clearTimeout(entry.leaseTimer);
    }
    this.watches.clear();
  }

  private async probeAll(taskId: string): Promise<void> {
    const entry = this.watches.get(taskId);
    if (!entry) return;

    const results = await Promise.all(
      entry.ports.map(async (port) => ({ port, state: await probePort(port) })),
    );

    // The entry may have been replaced/removed while we awaited.
    const current = this.watches.get(taskId);
    if (!current || current !== entry) return;

    let changed = false;
    for (const { port, state } of results) {
      if (current.states.get(port) !== state) {
        current.states.set(port, state);
        changed = true;
      }
    }
    if (!changed) return;

    this.broadcast({ taskId, results: Object.fromEntries(current.states) });
  }

  private broadcast(update: PortLivenessUpdate): void {
    broadcast('ports:liveness', update);
  }
}

function probePort(port: number): Promise<PortLiveness> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (state: PortLiveness) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(state);
    };

    socket.setTimeout(CONNECT_TIMEOUT_MS);
    socket.once('connect', () => finish('up'));
    socket.once('timeout', () => finish('down'));
    socket.once('error', () => finish('down'));

    try {
      socket.connect(port, '127.0.0.1');
    } catch {
      finish('down');
    }
  });
}

export const portLivenessService = new PortLivenessService();
