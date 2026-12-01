import { useMemo, useState } from 'react';
import { useResource } from '@renderer/platform';
import { remoteBranchTasks } from './resources';
import type { Project, Task } from '@shared/types';
import { DeleteDialog, type DeleteOption } from '@renderer/ui/blocks';
import type { DeleteProjectOptions } from '@shared/taskOptions';
import { plural } from '@renderer/lib';

const PROTECTED_BRANCHES = new Set([
  'main',
  'master',
  'develop',
  'development',
  'staging',
  'production',
  'release',
  'deploy',
]);

function isProtectedBranch(branch: string): boolean {
  return PROTECTED_BRANCHES.has(branch.toLowerCase());
}

interface DeleteProjectModalProps {
  project: Project;
  tasks: Task[];
  /** Why the project's tasks couldn't be read: the delete leaves their worktrees and branches. */
  tasksError?: string;
  onClose: () => void;
  /** Deletes `project`, the one the dialog shows (`confirmDeleteProject`). */
  onConfirm: (project: Project, options: DeleteProjectOptions) => Promise<void>;
}

const count = (n: number, one: string, many: string) => `(${plural(n, one, many)})`;

export function DeleteProjectModal({
  project,
  tasks,
  tasksError,
  onClose,
  onConfirm,
}: DeleteProjectModalProps) {
  const [deleteWorktreeDirs, setDeleteWorktreeDirs] = useState(true);
  const [deleteLocalBranches, setDeleteLocalBranches] = useState(true);
  const [deleteRemoteBranches, setDeleteRemoteBranches] = useState(false);

  const worktreeTasks = useMemo(() => tasks.filter((t) => t.useWorktree), [tasks]);

  const branchTasks = useMemo(
    () => tasks.filter((t) => t.branch && !isProtectedBranch(t.branch)),
    [tasks],
  );

  const candidateRemoteTasks = useMemo(
    () => branchTasks.filter((t) => t.branchCreatedByDash),
    [branchTasks],
  );

  // Keyed by the project and its candidates, never another project's
  // (`keepPrevious` off): the checkbox deletes branches on the remote.
  const remoteBranchTaskIds = useResource(
    remoteBranchTasks,
    candidateRemoteTasks.length > 0 ? { projectId: project.id, tasks: candidateRemoteTasks } : null,
  ).data;

  const remoteTasks = useMemo(
    () => candidateRemoteTasks.filter((t) => remoteBranchTaskIds?.includes(t.id)),
    [candidateRemoteTasks, remoteBranchTaskIds],
  );

  const options: DeleteOption[] = [];
  if (worktreeTasks.length > 0)
    options.push({
      label: 'Delete worktree folders',
      note: count(worktreeTasks.length, 'worktree', 'worktrees'),
      checked: deleteWorktreeDirs,
      onCheckedChange: setDeleteWorktreeDirs,
    });
  if (branchTasks.length > 0)
    options.push({
      label: 'Delete local branches',
      note: count(branchTasks.length, 'branch', 'branches'),
      checked: deleteLocalBranches,
      onCheckedChange: setDeleteLocalBranches,
    });
  if (remoteTasks.length > 0)
    options.push({
      label: 'Delete remote branches',
      note: count(remoteTasks.length, 'branch', 'branches'),
      checked: deleteRemoteBranches,
      onCheckedChange: setDeleteRemoteBranches,
    });

  return (
    <DeleteDialog
      title="Delete project?"
      subject={project.name}
      losses={
        tasksError
          ? `The project and all its tasks are removed from Dash. Its tasks couldn’t be read (${tasksError}), so their worktrees and branches stay.`
          : 'The project and all its tasks are removed from Dash.'
      }
      options={options}
      onConfirm={() =>
        onConfirm(project, { deleteWorktreeDirs, deleteLocalBranches, deleteRemoteBranches })
      }
      onClose={onClose}
    />
  );
}
