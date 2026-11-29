import { onSelect, shallowEqual, type StoreModule } from '@renderer/platform';
import { selectActiveTask, selectProjectHasGit, useProjects } from '@renderer/state/projects';
import { listenToCommitEvents } from './commitRun';
import { gitStatus, headMoved, useGit } from './gitStore';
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
    // A commit made, amended, pulled or pushed: the checkout's newest commit
    // and unpushed ones are other ones now. A file edit leaves them be.
    add(
      gitStatus.watch((cwd, { data: now }, { data: was }) => {
        if (!now || !was || now === was || !headMoved(was, now)) return;
        upstreamCommits.invalidate(cwd);
        lastCommit.invalidate(cwd);
      }),
    );
  },
};
