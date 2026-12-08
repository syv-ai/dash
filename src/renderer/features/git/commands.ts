import type { Command } from '@renderer/state/keyboard';
import { selectActiveTask, selectProjectHasGit, useProjects } from '@renderer/state/projects';
import { stageAll, unstageAll } from './actions';
import { useGit } from './gitStore';

/** The open task, when its folder has git: what the stage keys act in. */
function gitTask() {
  const s = useProjects.getState();
  const task = selectActiveTask(s);
  return task && selectProjectHasGit(s, task.projectId) ? task : null;
}

export const gitCommands: readonly Command[] = [
  {
    id: 'git.stageAll',
    label: 'Stage all files',
    category: 'Git',
    keys: { darwin: ['Meta+Shift+a'], other: ['Ctrl+Shift+a'] },
    enabled: () => gitTask() !== null,
    run: () => void stageAll(gitTask()!.path),
  },
  {
    id: 'git.unstageAll',
    label: 'Unstage all files',
    category: 'Git',
    keys: { darwin: ['Meta+Shift+u'], other: ['Ctrl+Shift+u'] },
    enabled: () => gitTask() !== null,
    run: () => void unstageAll(gitTask()!.path),
  },
  {
    id: 'git.commitGraph',
    label: 'Commit graph',
    category: 'Git',
    keys: { darwin: ['Meta+Shift+g'], other: ['Ctrl+Shift+g'] },
    run: () => useGit.getState().setShowCommitGraph((v) => !v),
  },
];
