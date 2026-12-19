import { onSelect, shallowEqual, type Release, type StoreModule } from '@renderer/platform';
import { commands } from '@renderer/state/keyboard';
import { selectActiveTask, selectProjectHasGit, useProjects } from '@renderer/state/projects';
import { gitCommands } from './commands';
import { listenToCommitEvents } from './commitRun';
import { gitStatus, headMoved, statusWatch } from './gitStore';
import { lastCommit, upstreamCommits } from './resources';
import { folderContentChanged } from '@renderer/features/files';

/**
 * The active task's status watch, moved when the task changes or its folder
 * gains or loses git (none for a plain folder's task); main's commit events;
 * what HEAD moving reads again; and the git commands.
 */
export const gitModule: StoreModule = {
  name: 'git',
  after: ['projects', 'files', 'keyboard'],
  init({ add }) {
    add(commands.register(gitCommands));
    let release: Release | null = null;
    add(
      onSelect(
        useProjects,
        (s) => {
          const task = selectActiveTask(s);
          return [task?.id, task?.path, selectProjectHasGit(s, task?.projectId)] as const;
        },
        ([id, cwd, hasGit]) => {
          release?.();
          release = id && cwd && hasGit ? statusWatch.acquire({ id, cwd }) : null;
        },
        { immediate: true, equals: shallowEqual },
      ),
    );
    add(() => release?.());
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
    // The status moved (a file edited, staged, committed): what a search of
    // the checkout's text found may be out of date.
    add(
      gitStatus.watch((cwd, { data: now }, { data: was }) => {
        if (now && was && now !== was) folderContentChanged(cwd);
      }),
    );
  },
};
