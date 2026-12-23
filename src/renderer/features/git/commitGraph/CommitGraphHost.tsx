import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { Project } from '@shared/types';
import { CommitGraphModal } from './CommitGraphModal';
import { useGit } from '../gitStore';
import { selectLiveTasks, selectProjectById, useProjects } from '@renderer/state/projects';

/** The commit graph on show. A plain folder has no commits to graph. */
export function CommitGraphHost() {
  const shown = useGit((s) => s.shownCommitGraph);
  const project = useProjects((s) => (shown ? selectProjectById(s, shown.projectId) : undefined));
  if (!shown || !project?.isGitRepo) return null;
  return <CommitGraph project={project} focusHash={shown.focusHash} />;
}

function CommitGraph({ project, focusHash }: { project: Project; focusHash: string | null }) {
  const tasks = useProjects(useShallow((s) => selectLiveTasks(s, project.id)));
  const taskBranches = useMemo(
    () =>
      new Map(
        tasks
          .filter((t) => t.branch)
          .map((t) => [t.branch, { id: t.id, name: t.name, useWorktree: t.useWorktree }]),
      ),
    [tasks],
  );
  const close = useGit.getState().closeCommitGraph;
  return (
    <CommitGraphModal
      projectPath={project.path}
      projectName={project.name}
      gitRemote={project.gitRemote}
      taskBranches={taskBranches}
      focusHash={focusHash}
      onClose={close}
      onSelectTask={(taskId) => {
        useProjects.getState().selectTask(project.id, taskId);
        close();
      }}
    />
  );
}
