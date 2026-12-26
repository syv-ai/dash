import { CornerDownRight, CornerLeftUp, Plus } from 'lucide-react';
import type { Task } from '@shared/types';
import { selectMainTask, selectTasksUnder, useProjects } from '@renderer/state/projects';
import { askMoveTask } from './dialogFlows';
import { selectMoveTargets } from './mainTaskChoices';
import { openNewTask } from './newTask';
import type { MenuParts } from './menuParts';

/** A task menu's items on main tasks: a new task under this one, and moving
 *  this one under another or out, each only where one level allows it. */
export function MainTaskItems({ task, Item }: { task: Task; Item: MenuParts['Item'] }) {
  const main = useProjects((s) => selectMainTask(s, task));
  const canMove = useProjects(
    (s) => selectTasksUnder(s, task).length === 0 && selectMoveTargets(s, task).length > 0,
  );
  return (
    <>
      {!main && (
        <Item onSelect={() => void openNewTask(task.projectId, { mainTaskId: task.id })}>
          <Plus size={13} strokeWidth={1.8} />
          New task under this
        </Item>
      )}
      {canMove && (
        <Item onSelect={() => askMoveTask(task.id)}>
          <CornerDownRight size={13} strokeWidth={1.8} />
          Move under…
        </Item>
      )}
      {main && (
        <Item onSelect={() => void useProjects.getState().moveTask(task, null)}>
          <CornerLeftUp size={13} strokeWidth={1.8} />
          {`Move out of ${main.name}`}
        </Item>
      )}
    </>
  );
}
