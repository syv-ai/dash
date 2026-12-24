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

/** A graph is open to put away, or the active project has one to open. */
function canToggleCommitGraph(): boolean {
  const s = useProjects.getState();
  return useGit.getState().shownCommitGraph !== null || selectProjectHasGit(s, s.activeProjectId);
}

/** The active project's commit graph, or the open one away. */
function toggleCommitGraph(): void {
  const { shownCommitGraph, openCommitGraph, closeCommitGraph } = useGit.getState();
  const { activeProjectId } = useProjects.getState();
  if (shownCommitGraph) closeCommitGraph();
  else if (activeProjectId) openCommitGraph(activeProjectId);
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
    enabled: canToggleCommitGraph,
    run: toggleCommitGraph,
  },
];
