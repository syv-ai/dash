/**
 * The ports drawer's data, per task: the declared ports, their liveness and
 * Dash's ownership of each service, as resources (latest wins, never another
 * task's data under this one), and main's liveness watch as a ref-counted
 * watch that the drawer holds while it shows the task.
 *
 * Main's events invalidate the list and the service states and write the
 * liveness through (`portsModule`). Once the watch is up, the list and the
 * liveness load again: an edit made before main was watching reached no
 * page, and the probing it started is what the liveness reads.
 */
import { create } from 'zustand';
import type { PortLiveness, TaskPort } from '@shared/types';
import {
  bus,
  createResource,
  createWatch,
  ipc,
  unwrap,
  type ShownState,
  type StoreModule,
} from '@renderer/platform';

export type ServiceStates = Record<string, { ownedTabId: string | null }>;

const byTask = (taskId: string) => taskId;

export const portsList = createResource<string, TaskPort[]>({
  name: 'ports.list',
  key: byTask,
  fetch: async (taskId) => unwrap(await ipc().portsList(taskId)),
});

export const portsLiveness = createResource<string, Record<number, PortLiveness>>({
  name: 'ports.liveness',
  key: byTask,
  fetch: async (taskId) => unwrap(await ipc().portsLivenessGet(taskId)),
});

/** Which services Dash runs (a live PTY): decides whether Logs focuses the run tab. */
export const portsServices = createResource<string, ServiceStates>({
  name: 'ports.services',
  key: byTask,
  fetch: async (taskId) => unwrap(await ipc().portsServiceStatus(taskId)),
});

export const portsWatch = createWatch<string>({
  key: byTask,
  start: async (taskId) => {
    try {
      unwrap(await ipc().portsWatch(taskId));
    } catch (error) {
      // An unknown task (deleted meanwhile): nothing to watch, nothing to stop.
      console.warn('[ports] watch failed', taskId, error);
      return;
    }
    portsList.invalidate(taskId);
    portsLiveness.invalidate(taskId);
    return () =>
      void ipc()
        .portsUnwatch(taskId)
        .catch(() => {});
  },
});

const useRefreshing = create<{ tasks: ReadonlySet<string> }>(() => ({ tasks: new Set() }));

function setRefreshing(taskId: string, on: boolean): void {
  useRefreshing.setState(({ tasks }) => {
    const next = new Set(tasks);
    if (on) next.add(taskId);
    else next.delete(taskId);
    return { tasks: next };
  });
}

export const isRefreshing = (taskId: string): boolean => useRefreshing.getState().tasks.has(taskId);

/** Whether a re-scan of the task's ports is running (the refresh button spins). */
export const usePortsRefreshing = (taskId: string | null): boolean =>
  useRefreshing((s) => taskId !== null && s.tasks.has(taskId));

/**
 * Re-scan the task's ports through main (`ports:refresh` re-reads ports.json
 * and allocates), taking the result as the list. One at a time per task. A
 * failure stays in the list's state; the list keeps what it had.
 */
export async function refreshPorts(taskId: string): Promise<void> {
  if (isRefreshing(taskId)) return;
  setRefreshing(taskId, true);
  try {
    await portsList.refresh(taskId, async (id) => unwrap(await ipc().portsRefresh(id)));
  } catch {
    // The resource carries it.
  } finally {
    setRefreshing(taskId, false);
  }
}

// What a row and the drawer's header ask of main. Main pushes the outcome
// (`ports:service:changed`, `ports:liveness`), so each only waits for the call.

export async function startService(taskId: string, port: TaskPort): Promise<void> {
  await ipc().portsServiceStart(taskId, port);
}

export async function stopService(taskId: string, port: TaskPort): Promise<void> {
  await ipc().portsServiceStop(taskId, port);
}

export async function startAllServices(taskId: string): Promise<void> {
  await ipc().portsServiceStartAll(taskId);
}

export async function stopAllServices(taskId: string): Promise<void> {
  await ipc().portsServiceStopAll(taskId);
}

/** The service's terminal if Dash runs it, else its logs command. */
export function showServiceLogs(taskId: string, port: TaskPort): void {
  void ipc().portsServiceLogs(taskId, port);
}

export function openPortInBrowser(hostPort: number): void {
  void ipc().portsOpenUrl(hostPort);
}

const NO_PORTS: TaskPort[] = [];

/**
 * What the drawer shows of a task's list read with `keepPrevious`: on a task
 * switch the previous task's list holds the split (`hasContent`) while the
 * new one loads, so the layout does not jump, but its rows are never shown
 * (a row's Run acts on the task). Once the new list has settled, failed
 * included, only the task's own list counts.
 */
export function shownPorts(list: ShownState<TaskPort[]>): {
  ports: TaskPort[];
  hasContent: boolean;
} {
  if (list.placeholder) {
    return { ports: NO_PORTS, hasContent: list.status === 'loading' && list.data!.length > 0 };
  }
  const ports = list.data ?? NO_PORTS;
  return { ports, hasContent: ports.length > 0 };
}

export interface PortsSummary {
  /** ≥1 port has a runCommand — gates the header Run-all button. */
  anyRunnable: boolean;
  /** Every runnable port is up — disables Run-all. */
  allRunnableUp: boolean;
  /** ≥1 service is running (Dash-owned or listening) — gates Stop-all. */
  anyRunning: boolean;
  livenessSummary: { up: number; total: number };
}

/**
 * A service counts as "up" when Dash owns its live PTY or the liveness probe
 * sees the port listening — the rule the row dots use, so the header counter
 * tracks them. A running-but-not-listening service (bound the default port,
 * not the allocated one) would otherwise leave the counter stuck at 0.
 */
export function portsSummary(
  ports: readonly TaskPort[],
  liveness: Record<number, PortLiveness>,
  services: ServiceStates,
): PortsSummary {
  const isUp = (p: TaskPort) =>
    Boolean(services[p.label]?.ownedTabId) || liveness[p.hostPort] === 'up';
  const up = ports.filter(isUp).length;
  const runnable = ports.filter((p) => p.runCommand);
  const anyRunnable = runnable.length > 0;
  return {
    anyRunnable,
    allRunnableUp: anyRunnable && runnable.every(isUp),
    anyRunning: up > 0,
    livenessSummary: { up, total: ports.length },
  };
}

/** Main's ports events: a config edit or a service start/stop refetches, a probe writes through. */
export const portsModule: StoreModule = {
  name: 'ports',
  after: ['projects'],
  init({ add }) {
    add(bus.on('ports:configChanged', ({ taskId }) => portsList.invalidate(taskId)));
    add(bus.on('ports:service:changed', ({ taskId }) => portsServices.invalidate(taskId)));
    add(bus.on('ports:liveness', ({ taskId, results }) => portsLiveness.set(taskId, results)));
  },
};
