import { create } from 'zustand';
import type { SupervisorSession, Task } from '@shared/types';
import { bus, ipc, toast, type StoreModule } from '@renderer/platform';
import { replaceEqualDeep } from '@renderer/lib';
import { useProjects } from '@renderer/state/projects';

interface SessionsStore {
  /** Every session under Claude Code's supervisor (`claude agents --json --all`),
   *  refreshed by main's reconcile loop. Task-owned rows are matched by
   *  `Task.jobId`; the rest are "foreign" and listed per project. */
  sessions: SupervisorSession[];
  stop: (jobId: string) => Promise<void>;
  remove: (jobId: string) => Promise<void>;
  /** Turn a foreign session into a task under `projectId`; resolves with the task. */
  adopt: (projectId: string, jobId: string) => Promise<Task | null>;
}

export const useSessions = create<SessionsStore>(() => ({
  sessions: [],

  stop: async (jobId) => {
    const resp = await ipc().sessionStop(jobId);
    if (!resp.success) toast.error(resp.error ?? 'Could not stop the session');
  },

  remove: async (jobId) => {
    const resp = await ipc().sessionRemove(jobId);
    if (!resp.success) toast.error(resp.error ?? 'Could not remove the session');
  },

  adopt: async (projectId, jobId) => {
    const resp = await ipc().sessionAdopt({ projectId, jobId });
    if (!resp.success) {
      toast.error(resp.error);
      return null;
    }
    await useProjects.getState().loadTasks(projectId);
    return resp.data;
  },
}));

/** The supervisor's sessions: main's listing now, then each one its reconcile loop pushes. */
export const sessionsModule: StoreModule = {
  name: 'sessions',
  init({ add }) {
    const receive = (rows: SupervisorSession[]) =>
      useSessions.setState((s) => ({ sessions: replaceEqualDeep(s.sessions, rows) }));
    add(bus.on('session:list', receive));
    void ipc()
      .sessionList()
      .then((resp) => {
        if (resp.success && resp.data) receive(resp.data);
      });
  },
};
