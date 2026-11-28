import { onSelect, shallowEqual, type StoreModule } from '@renderer/platform';
import { selectActiveTask, selectProjectHasGit, useProjects } from '@renderer/state/projects';
import { listenToCommitEvents } from './commitRun';
import { headMoved, useGit } from './gitStore';
import { lastCommit, upstreamCommits } from './resources';

/**
 * The active task's git watch and poll, re-wired when the task changes or its
 * folder gains or loses git (none for a plain folder's task); main's commit
 * events; and what HEAD moving reads again.
 */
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
    add(listenToCommitEvents());
    // A commit made, amended, pulled or pushed: the newest commit and the
    // unpushed ones are other ones now. A file edit leaves them be.
    add(
      onSelect(
        useGit,
        (s) => [s.gitStatusCwd, s.gitStatus] as const,
        ([cwd, status], prev) => {
          const [prevCwd, prevStatus] = prev ?? [];
          if (!cwd || !status || !prevStatus || prevCwd !== cwd) return;
          if (!headMoved(prevStatus, status)) return;
          upstreamCommits.invalidate(cwd);
          lastCommit.invalidate(cwd);
        },
        { equals: shallowEqual },
      ),
    );
  },
};
