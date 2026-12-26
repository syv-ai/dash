import { create } from 'zustand';
import { caught } from '@shared/caught';
import type { JobRef, SupervisorSession } from '@shared/supervisor';
import type { Task } from '@shared/types';
import { bus, request, snapshot, toast, type StoreModule } from '@renderer/platform';
import { replaceEqualDeep } from '@renderer/lib';
import { commands } from '@renderer/state/keyboard';
import { useProjects } from '@renderer/state/projects';
import { sidebarCommands } from './commands';

interface SessionsStore {
  /** Every session under Claude Code's supervisors (`claude agents --json --all`),
   *  refreshed by main's reconcile loop. Task-owned rows are matched by
   *  their job; the rest are "foreign" and listed per project. */
  sessions: SupervisorSession[];
  stop: (job: JobRef) => Promise<void>;
  remove: (job: JobRef) => Promise<void>;
  /** Turn a foreign session into a task under `projectId`; resolves with the task. */
  adopt: (projectId: string, job: JobRef) => Promise<Task | null>;
}

export const useSessions = create<SessionsStore>(() => ({
  sessions: [],

  stop: async (job) => {
    try {
      await request('session:stop', job);
    } catch (e) {
      toast.failure('Could not stop the session', e);
    }
  },

  remove: async (job) => {
    try {
      await request('session:remove', job);
    } catch (e) {
      toast.failure('Could not remove the session', e);
    }
  },

  adopt: async (projectId, job) => {
    let task: Task;
    try {
      task = await request('session:adopt', { projectId, ...job });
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
