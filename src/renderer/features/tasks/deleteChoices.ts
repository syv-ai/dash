import { useState } from 'react';
import type { DeleteTaskOptions } from '@shared/types';

/** What the dialog's boxes say; `archiveUnder`: the open tasks under it are archived too, else they move out. */
export type DeleteChoices = Required<Omit<DeleteTaskOptions, 'tasksUnder'>> & {
  archiveUnder: boolean;
};

/** What the delete-task dialog offers to remove with the task, as it opens. */
export const DEFAULT_CHOICES: DeleteChoices = {
  deleteWorktreeDir: true,
  deleteLocalBranch: true,
  deleteRemoteBranch: false,
  archiveUnder: false,
};

/** The choices made, and the task they were made for. */
export interface HeldChoices {
  taskId: string;
  choices: DeleteChoices;
}

/** The choices for `taskId`: those held when they are its own, else the
 *  defaults, so a choice never carries over to another task (race #220). */
export function choicesFor(held: HeldChoices, taskId: string): HeldChoices {
  return held.taskId === taskId ? held : { taskId, choices: DEFAULT_CHOICES };
}

/** The delete the choices ask for: a task with no worktree has none to remove,
 *  one with no open tasks under it nothing to choose for them. */
export function deleteOptions(
  { archiveUnder, ...worktree }: DeleteChoices,
  of: { useWorktree: boolean; under: number },
): DeleteTaskOptions | undefined {
  if (!of.useWorktree && of.under === 0) return undefined;
  return {
    ...(of.useWorktree && worktree),
    ...(of.under > 0 && { tasksUnder: archiveUnder ? 'archive' : 'moveOut' }),
  };
}

/** The delete-task dialog's choices for `taskId`, back at the defaults
 *  whenever the dialog shows another task (A → B → A included). */
export function useDeleteChoices(taskId: string) {
  const [held, setHeld] = useState<HeldChoices>({ taskId, choices: DEFAULT_CHOICES });
  const current = choicesFor(held, taskId);
  // Another task: reset now, during render, so A's choices are gone for good.
  if (current !== held) setHeld(current);
  const set = (key: keyof DeleteChoices) => (value: boolean) =>
    setHeld((was) => {
      const own = choicesFor(was, taskId);
      return { taskId, choices: { ...own.choices, [key]: value } };
    });
  return { choices: current.choices, set };
}
