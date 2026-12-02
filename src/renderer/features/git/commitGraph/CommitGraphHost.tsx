import { useMemo } from 'react';
import type { Project } from '@shared/types';
import { CommitGraphModal } from './CommitGraphModal';
import { useGit } from '../gitStore';
import { useShallow } from 'zustand/react/shallow';
import { selectActiveProject, selectLiveTasks, useProjects } from '@renderer/state/projects';

/** The active project's commit graph while it is open. A plain folder has no commits to graph. */
export function CommitGraphHost() {
  const open = useGit((s) => s.showCommitGraph);
  const project = useProjects(selectActiveProject);
  if (!open || !project?.isGitRepo) return null;
  return <CommitGraph project={project} />;
}

function CommitGraph({ project }: { project: Project }) {
  const tasks = useProjects(useShallow((s) => selectLiveTasks(s, project.id)));
  const focusHash = useGit((s) => s.commitGraphFocusHash);
  const taskBranches = useMemo(
    () =>
      new Map(
        tasks
          .filter((t) => t.branch)
          .map((t) => [t.branch, { id: t.id, name: t.name, useWorktree: t.useWorktree }]),
      ),
    [tasks],
  );
  const close = () => {
    useGit.getState().setShowCommitGraph(false);
    useGit.getState().setCommitGraphFocusHash(null);
  };
  return (
    <CommitGraphModal
      projectPath={project.path}
      projectName={project.name}
      gitRemote={project.gitRemote}
      taskBranches={taskBranches}
      focusHash={focusHash}
      onClose={close}
      onSelectTask={(taskId) => {
        useProjects.getState().setActiveTask(taskId);
        close();
      }}
    />
  );
}
