import { useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { Task } from '@shared/types';
import { Dialog, DialogBody, DialogFooter, DialogHeader } from '@renderer/ui/blocks';
import { Button, useModalClose } from '@renderer/ui/primitives';
import { useProjects } from '@renderer/state/projects';
import { useUi } from '@renderer/state/ui';
import { MainTaskPicker } from './MainTaskPicker';
import { selectMoveTargets } from './mainTaskChoices';

/** The "Move under" dialog, on `moveTaskTarget` (`askMoveTask`). */
export function MoveTaskHost() {
  const task = useUi((s) => s.moveTaskTarget);
  const setTarget = useUi((s) => s.setMoveTaskTarget);
  if (!task) return null;
  return (
    <Dialog key={task.id} size="sm" onClose={() => setTarget(null)}>
      <MoveTask task={task} />
    </Dialog>
  );
}

function MoveTask({ task }: { task: Task }) {
  const close = useModalClose();
  const mainTasks = useProjects(useShallow((s) => selectMoveTargets(s, task)));
  const [picked, setPicked] = useState<string | null>(null);
  // One archived while the dialog is open is no choice any more.
  const mainTaskId = mainTasks.find((t) => t.id === picked)?.id ?? mainTasks[0]?.id;

  async function move() {
    if (mainTaskId && (await useProjects.getState().moveTask(task, mainTaskId))) close();
  }

  return (
    <>
      <DialogHeader title="Move under a main task" description={task.name} />
      <DialogBody>
        <MainTaskPicker mainTasks={mainTasks} value={mainTaskId ?? null} onChange={setPicked} />
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={close}>
          Cancel
        </Button>
        <Button onClick={() => void move()} disabled={!mainTaskId}>
          Move
        </Button>
      </DialogFooter>
    </>
  );
}
