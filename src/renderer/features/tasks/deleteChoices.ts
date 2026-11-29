import { useState } from 'react';
import type { DeleteTaskOptions } from '@shared/types';

/** What the delete-task dialog offers to remove with the task, as it opens. */
export const DEFAULT_CHOICES: Required<DeleteTaskOptions> = {
  deleteWorktreeDir: true,
  deleteLocalBranch: true,
  deleteRemoteBranch: false,
};

/** The choices made, and the task they were made for. */
export interface HeldChoices {
  taskId: string;
  choices: Required<DeleteTaskOptions>;
}

/** The choices for `taskId`: those held when they are its own, else the
 *  defaults, so a choice never carries over to another task (race #220). */
export function choicesFor(held: HeldChoices, taskId: string): HeldChoices {
  return held.taskId === taskId ? held : { taskId, choices: DEFAULT_CHOICES };
}

/** The delete-task dialog's choices for `taskId`, back at the defaults
 *  whenever the dialog shows another task (A → B → A included). */
export function useDeleteChoices(taskId: string) {
  const [held, setHeld] = useState<HeldChoices>({ taskId, choices: DEFAULT_CHOICES });
  const current = choicesFor(held, taskId);
  // Another task: reset now, during render, so A's choices are gone for good.
  if (current !== held) setHeld(current);
  const set = (key: keyof DeleteTaskOptions) => (value: boolean) =>
    setHeld((was) => {
      const own = choicesFor(was, taskId);
      return { taskId, choices: { ...own.choices, [key]: value } };
    });
  return { choices: current.choices, set };
}
