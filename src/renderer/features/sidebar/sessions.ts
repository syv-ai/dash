import { create } from 'zustand';
import { caught } from '@shared/caught';
import type { SupervisorSession } from '@shared/supervisor';
import type { Task } from '@shared/types';
import { bus, request, snapshot, toast, type StoreModule } from '@renderer/platform';
import { replaceEqualDeep } from '@renderer/lib';
import { commands } from '@renderer/state/keyboard';
import { useProjects } from '@renderer/state/projects';
import { sidebarCommands } from './commands';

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
    try {
      await request('session:stop', jobId);
    } catch (e) {
      toast.failure('Could not stop the session', e);
    }
  },

  remove: async (jobId) => {
    try {
      await request('session:remove', jobId);
    } catch (e) {
      toast.failure('Could not remove the session', e);
    }
  },

  adopt: async (projectId, jobId) => {
    let task: Task;
    try {
      task = await request('session:adopt', { projectId, jobId });
    } catch (e) {
      toast.failure('Could not adopt the session', e);
      return null;
    }
    await useProjects.getState().loadTasks(projectId);
    return task;
  },
}));

/** The supervisor's sessions: main's listing now, then each one its reconcile
 *  loop pushes; and the sidebar's commands. */
export const sessionsModule: StoreModule = {
  name: 'sessions',
  after: ['keyboard'],
  init({ add }) {
    add(commands.register(sidebarCommands));
    const receive = (rows: SupervisorSession[]) =>
      useSessions.setState((s) => ({ sessions: replaceEqualDeep(s.sessions, rows) }));
    add(bus.on('session:list', receive));
    // A failed first read leaves the list as it was until the next push.
    void snapshot('session:list').then(receive, (err: unknown) =>
      caught('sessions.list', err, 'the first read failed'),
    );
  },
};
