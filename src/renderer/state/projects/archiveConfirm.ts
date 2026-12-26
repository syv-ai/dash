import type { Task } from '@shared/types';
import type { ConfirmOptions } from '@renderer/platform';
import { plural } from '@renderer/lib';

/**
 * What a person answers before a task is archived: about its protection, and
 * the open tasks under it, which are archived too when the box is ticked and
 * else move out. Null for a task with neither, archived at once.
 */
export function archiveConfirm(task: Task, under: readonly Task[]): ConfirmOptions | null {
  if (!task.protected && under.length === 0) return null;
  const isProtected = task.protected
    ? [`${task.name} is protected: agents can't archive or delete it.`]
    : [];
  const protectedUnder = protectedLabel(under);
  const aboutUnder =
    under.length > 0
      ? [
          `${plural(under.length, 'open task')} ${under.length === 1 ? 'is' : 'are'} under it${protectedUnder && `, ${protectedUnder}`}. Archive them too, or they move out to the project's top level and go on.`,
        ]
      : [];
  return {
    title: `Archive ${task.name}?`,
    message: [
      ...isProtected,
      ...aboutUnder,
      'Archiving puts a session to sleep and takes the task off the list; restoring brings it back.',
    ].join(' '),
    confirmLabel: 'Archive',
    ...(under.length > 0 && { checkbox: `Archive ${underLabel(under.length)} too` }),
  };
}

/** "the task under it", "the 3 tasks under it". */
export const underLabel = (count: number): string =>
  count === 1 ? 'the task under it' : `the ${count} tasks under it`;

/** How many of the tasks under one are protected: "2 of them protected"; empty for none. */
export function protectedLabel(under: readonly Task[]): string {
  const count = under.filter((t) => t.protected).length;
  if (count === 0) return '';
  return under.length === 1 ? 'protected' : `${count} of them protected`;
}
