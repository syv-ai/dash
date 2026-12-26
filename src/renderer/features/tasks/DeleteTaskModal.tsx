import { useShallow } from 'zustand/react/shallow';
import { Shield } from 'lucide-react';
import type { DeleteTaskOptions, Task } from '@shared/types';
import { Notice } from '@renderer/ui/primitives';
import { DeleteDialog, type DeleteOption } from '@renderer/ui/blocks';
import { useResource } from '@renderer/platform';
import { remoteBranch } from './resources';
import {
  protectedLabel,
  selectTasksUnder,
  underLabel,
  useProjects,
} from '@renderer/state/projects';
import { deleteOptions, useDeleteChoices } from './deleteChoices';

interface DeleteTaskModalProps {
  task: Task;
  onClose: () => void;
  /** Deletes `task`, the one the dialog shows (`confirmDeleteTask`). */
  onConfirm: (task: Task, options?: DeleteTaskOptions) => Promise<void>;
}

export function DeleteTaskModal({ task, onClose, onConfirm }: DeleteTaskModalProps) {
  const { choices, set } = useDeleteChoices(task.id);
  const under = useProjects(useShallow((s) => selectTasksUnder(s, task)));
  // Only a branch Dash made is offered for deletion on the remote.
  const offersRemote = task.useWorktree && task.branchCreatedByDash && !!task.branch;
  const hasRemoteBranch =
    useResource(remoteBranch, offersRemote ? { cwd: task.path, branch: task.branch } : null)
      .data === true;

  const options: DeleteOption[] = [];
  if (task.useWorktree) {
    options.push(
      {
        label: 'Delete the worktree folder',
        note: task.path.split(/[\\/]/).slice(-3).join('/'),
        checked: choices.deleteWorktreeDir,
        onCheckedChange: set('deleteWorktreeDir'),
      },
      {
        label: 'Delete the local branch',
        note: task.branch,
        checked: choices.deleteLocalBranch,
        onCheckedChange: set('deleteLocalBranch'),
      },
    );
    if (hasRemoteBranch)
      options.push({
        label: 'Delete the remote branch',
        note: `origin/${task.branch}`,
        checked: choices.deleteRemoteBranch,
        onCheckedChange: set('deleteRemoteBranch'),
      });
  }

  const protectedUnder = protectedLabel(under);
  if (under.length > 0)
    options.push({
      label: `Archive ${underLabel(under.length)}`,
      note: `${protectedUnder && `(${protectedUnder}) `}${under.length === 1 ? 'or it moves out' : 'or they move out'}`,
      checked: choices.archiveUnder,
      onCheckedChange: set('archiveUnder'),
    });

  return (
    <DeleteDialog
      title="Delete task?"
      subject={task.name}
      losses={
        (task.protected || !task.useWorktree) && (
          <>
            {task.protected && (
              <Notice icon={<Shield size={14} strokeWidth={1.8} />}>
                {task.name} is protected: agents can&apos;t archive or delete it.
              </Notice>
            )}
            {!task.useWorktree && <p>The task and its session are removed from Dash.</p>}
          </>
        )
      }
      options={options}
      onConfirm={() =>
        onConfirm(
          task,
          deleteOptions(choices, { useWorktree: task.useWorktree, under: under.length }),
        )
      }
      onClose={onClose}
    />
  );
}
