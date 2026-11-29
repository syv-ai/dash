import { useState } from 'react';
import { Shield } from 'lucide-react';
import type { Task } from '@shared/types';
import { Notice } from '@renderer/ui/primitives';
import { DeleteDialog, type DeleteOption } from '@renderer/ui/blocks';
import { useResource } from '@renderer/platform';
import { remoteBranch } from './resources';

interface RemoveWorktreeOptions {
  deleteWorktreeDir: boolean;
  deleteLocalBranch: boolean;
  deleteRemoteBranch: boolean;
}

const DEFAULT_CHOICES: RemoveWorktreeOptions = {
  deleteWorktreeDir: true,
  deleteLocalBranch: true,
  deleteRemoteBranch: false,
};

/** The choices for `taskId`, back to their defaults when the task changes, so
 *  they are always this task's (race #220); the dialog stays mounted. */
function useChoices(taskId: string) {
  const [held, setHeld] = useState({ taskId, ...DEFAULT_CHOICES });
  const choices = held.taskId === taskId ? held : { taskId, ...DEFAULT_CHOICES };
  const set = (key: keyof RemoveWorktreeOptions) => (value: boolean) =>
    setHeld({ ...choices, [key]: value });
  return { choices, set };
}

interface DeleteTaskModalProps {
  task: Task;
  onClose: () => void;
  onConfirm: (options?: RemoveWorktreeOptions) => Promise<void>;
}

export function DeleteTaskModal({ task, onClose, onConfirm }: DeleteTaskModalProps) {
  const { choices, set } = useChoices(task.id);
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
          task.useWorktree
            ? {
                deleteWorktreeDir: choices.deleteWorktreeDir,
                deleteLocalBranch: choices.deleteLocalBranch,
                deleteRemoteBranch: choices.deleteRemoteBranch,
              }
            : undefined,
        )
      }
      onClose={onClose}
    />
  );
}
