import { onSelect, shallowEqual, type StoreModule } from '@renderer/platform';
import { selectActiveTask, selectProjectHasGit, useProjects } from '@renderer/state/projects';
import { useGit } from './gitStore';

/** The active task's git watch and poll, re-wired when the task changes or
 *  its folder gains or loses git; none for a plain folder's task. */
export const gitModule: StoreModule = {
  name: 'git',
  after: ['projects'],
  init({ add }) {
    add(
      onSelect(
        useProjects,
        (s) => {
          const task = selectActiveTask(s);
          return [task, task?.id, task?.path, selectProjectHasGit(s, task?.projectId)] as const;
        },
        ([task, , , hasGit], prev) => {
          if (prev) useGit.getState().stopWatch();
          useGit.getState().watchActiveTask(hasGit ? task : null);
        },
        // The task object itself changes on every list load: only its id, path and git count.
        { immediate: true, equals: (a, b) => shallowEqual(a.slice(1), b.slice(1)) },
      ),
    );
    add(() => useGit.getState().stopWatch());
  },
};
