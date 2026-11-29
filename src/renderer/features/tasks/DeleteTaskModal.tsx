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

interface DeleteTaskModalProps {
  task: Task;
  onClose: () => void;
  onConfirm: (options?: RemoveWorktreeOptions) => Promise<void>;
}

export function DeleteTaskModal(props: DeleteTaskModalProps) {
  // Keyed by task: the choices are this task's (race #220).
  return <DeleteTaskDialog key={props.task.id} {...props} />;
}

function DeleteTaskDialog({ task, onClose, onConfirm }: DeleteTaskModalProps) {
  const [deleteWorktreeDir, setDeleteWorktreeDir] = useState(true);
  const [deleteLocalBranch, setDeleteLocalBranch] = useState(true);
  const [deleteRemoteBranch, setDeleteRemoteBranch] = useState(false);
  const [busy, setBusy] = useState(false);
  // Only a branch Dash made is offered for deletion on the remote.
  const offersRemote = task.useWorktree && task.branchCreatedByDash && !!task.branch;
  const hasRemoteBranch =
    useResource(remoteBranch, offersRemote ? { cwd: task.path, branch: task.branch } : null)
      .data === true;

  async function confirm() {
    setBusy(true);
    try {
      await onConfirm(
        task.useWorktree ? { deleteWorktreeDir, deleteLocalBranch, deleteRemoteBranch } : undefined,
      );
    } finally {
      setBusy(false);
    }
  }

  const options: DeleteOption[] = [];
  if (task.useWorktree) {
    options.push(
      {
        label: 'Delete the worktree folder',
        note: task.path.split(/[\\/]/).slice(-3).join('/'),
        checked: deleteWorktreeDir,
        onCheckedChange: setDeleteWorktreeDir,
      },
      {
        label: 'Delete the local branch',
        note: task.branch,
        checked: deleteLocalBranch,
        onCheckedChange: setDeleteLocalBranch,
      },
    );
    if (hasRemoteBranch)
      options.push({
        label: 'Delete the remote branch',
        note: `origin/${task.branch}`,
        checked: deleteRemoteBranch,
        onCheckedChange: setDeleteRemoteBranch,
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
      busy={busy}
      onConfirm={() => void confirm()}
      onClose={onClose}
    />
  );
}
