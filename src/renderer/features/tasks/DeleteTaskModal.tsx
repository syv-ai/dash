import React, { useState } from 'react';
import { Trash2, Loader2, Shield } from 'lucide-react';
import type { Task } from '@shared/types';
import { Button, Notice, useModalClose } from '@renderer/ui/primitives';
import { CheckboxField } from '@renderer/ui/components';
import { Dialog, DialogBody, DialogFooter, DialogHeader } from '@renderer/ui/blocks';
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
  return (
    <Dialog size="sm" onClose={props.onClose}>
      {/* Keyed by task: the choices are this task's (race #220). */}
      <DeleteTaskBody key={props.task.id} task={props.task} onConfirm={props.onConfirm} />
    </Dialog>
  );
}

interface DeleteTaskBodyProps {
  task: Task;
  onConfirm: (options?: RemoveWorktreeOptions) => Promise<void>;
}

function DeleteTaskBody({ task, onConfirm }: DeleteTaskBodyProps) {
  const close = useModalClose();
  const [deleteWorktreeDir, setDeleteWorktreeDir] = useState(true);
  const [deleteLocalBranch, setDeleteLocalBranch] = useState(true);
  const [deleteRemoteBranch, setDeleteRemoteBranch] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  // Only a branch Dash made is offered for deletion on the remote.
  const offersRemote = task.useWorktree && task.branchCreatedByDash && !!task.branch;
  const hasRemoteBranch =
    useResource(remoteBranch, offersRemote ? { cwd: task.path, branch: task.branch } : null)
      .data === true;

  async function handleConfirm() {
    setIsDeleting(true);
    try {
      if (task.useWorktree) {
        await onConfirm({ deleteWorktreeDir, deleteLocalBranch, deleteRemoteBranch });
      } else {
        await onConfirm();
      }
    } finally {
      setIsDeleting(false);
    }
  }

  return (
    <>
      <DialogHeader title="Delete task?" description={task.name} closeDisabled={isDeleting} />
      <DialogBody>
        {task.protected && (
          <Notice icon={<Shield size={14} strokeWidth={1.8} />} className="mb-2.5">
            {task.name} is protected: agents can't archive or delete it.
          </Notice>
        )}
        {task.useWorktree ? (
          <div className="grid gap-2.5">
            <CheckboxField
              checked={deleteWorktreeDir}
              onCheckedChange={setDeleteWorktreeDir}
              label={
                <>
                  Delete the worktree folder{' '}
                  <span className="text-ink-3">{task.path.split(/[\\/]/).slice(-3).join('/')}</span>
                </>
              }
            />
            <CheckboxField
              checked={deleteLocalBranch}
              onCheckedChange={setDeleteLocalBranch}
              label={
                <>
                  Delete the local branch <span className="text-ink-3">{task.branch}</span>
                </>
              }
            />
            {hasRemoteBranch && (
              <CheckboxField
                checked={deleteRemoteBranch}
                onCheckedChange={setDeleteRemoteBranch}
                label={
                  <>
                    Delete the remote branch{' '}
                    <span className="text-ink-3">origin/{task.branch}</span>
                  </>
                }
              />
            )}
          </div>
        ) : (
          <p className="type-body">The task and its session are removed from Dash.</p>
        )}
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={close} disabled={isDeleting}>
          Cancel
        </Button>
        <Button variant="destructive" onClick={() => void handleConfirm()} disabled={isDeleting}>
          {isDeleting ? (
            <Loader2 size={14} strokeWidth={1.8} className="animate-spin" />
          ) : (
            <Trash2 size={14} strokeWidth={1.8} />
          )}
          {isDeleting ? 'Deleting…' : 'Delete'}
        </Button>
      </DialogFooter>
    </>
  );
}
