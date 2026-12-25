/**
 * The ports drawer's data, per task, as resources, and main's liveness watch,
 * ref-counted while the drawer shows the task. Once the watch is up, the list
 * and liveness load again: an edit made before main was watching reached no
 * page, and the probing it started is what the liveness reads.
 */
import { create } from 'zustand';
import { caught } from '@shared/caught';
import type { PortLiveness, PortsServiceRequest, TaskPort } from '@shared/ports';
import {
  bus,
  createResource,
  createWatch,
  ipc,
  request,
  type ShownState,
  type StoreModule,
  toast,
} from '@renderer/platform';

export type ServiceStates = Record<string, { ownedTabId: string | null }>;

const byTask = (taskId: string) => taskId;

export const portsList = createResource<string, TaskPort[]>({
  name: 'ports.list',
  key: byTask,
  fetch: (taskId) => request('ports:list', taskId),
});

export const portsLiveness = createResource<string, Record<number, PortLiveness>>({
  name: 'ports.liveness',
  key: byTask,
  fetch: (taskId) => request('ports:getLiveness', taskId),
});

/** Which services Dash runs (a live PTY): decides whether Logs focuses the run tab. */
export const portsServices = createResource<string, ServiceStates>({
  name: 'ports.services',
  key: byTask,
  fetch: (taskId) => request('service:status', taskId),
});

export const portsWatch = createWatch<string>({
  key: byTask,
  start: async (taskId) => {
    try {
      await request('watch:hold', { kind: 'ports', taskId });
    } catch (error) {
      // An unknown task (deleted meanwhile): nothing to watch, nothing to stop.
      caught('ports.hold', error, `task ${taskId} is not watched`);
      return;
    }
    portsList.invalidate(taskId);
    portsLiveness.invalidate(taskId);
    return () =>
      void ipc()
        .invoke('watch:release', { kind: 'ports', taskId })
        .catch((err: unknown) => caught('ports.release', err));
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

/** @internal Test seam: the store's tests run without React, so they read what `usePortsRefreshing` reads. */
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
    await portsList.refresh(taskId, (id) => request('ports:refresh', id));
  } catch {
    // The resource carries it.
  } finally {
    setRefreshing(taskId, false);
  }
}

// What a row and the drawer's header ask of main. Main pushes the outcome
// (`service:changed`, `ports:liveness`) and toasts a service op's
// failure itself, so each only waits for the call.

const serviceRun = async (req: PortsServiceRequest): Promise<void> => {
  await ipc().invoke('service:run', req);
};

export function startService(taskId: string, port: TaskPort): Promise<void> {
  return serviceRun({ taskId, op: 'start', label: port.label });
}

export function stopService(taskId: string, port: TaskPort): Promise<void> {
  return serviceRun({ taskId, op: 'stop', label: port.label });
}

export function startAllServices(taskId: string): Promise<void> {
  return serviceRun({ taskId, op: 'startAll' });
}

export function stopAllServices(taskId: string): Promise<void> {
  return serviceRun({ taskId, op: 'stopAll' });
}

/** The service's terminal if Dash runs it, else its logs command. */
export function showServiceLogs(taskId: string, port: TaskPort): void {
  void serviceRun({ taskId, op: 'logs', label: port.label });
}

/** Main doesn't say when the browser won't open: a refusal is toasted here. */
export function openPortInBrowser(hostPort: number): void {
  void (async () => {
    try {
      await request('ports:openUrl', hostPort);
    } catch (error) {
      toast.failure(`Couldn’t open localhost:${hostPort}`, error);
    }
  })();
}

const NO_PORTS: TaskPort[] = [];

/**
 * What the drawer shows of a list read with `keepPrevious`: the previous task's
 * list holds the layout while the new one loads, but its rows are never shown
 * (a row's Run acts on the task).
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
 * A service is "up" when Dash owns its live PTY or the port listens, as the row
 * dots say: a service bound to the default port, not the allocated one, would
 * otherwise leave the counter stuck at 0.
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
    add(bus.on('service:changed', ({ taskId }) => portsServices.invalidate(taskId)));
    add(bus.on('ports:liveness', ({ taskId, results }) => portsLiveness.set(taskId, results)));
  },
};
