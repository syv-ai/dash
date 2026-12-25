import { z } from 'zod';
import type { CallerKind } from '@main/utils/callers';

/** A capability's optional `taskId`, described as `what` names it. */
export const taskIdField = (what: string) =>
  z.string().optional().describe(`${what}; an agent inside a task may leave it out for its own`);

/** An issue's, PR's or work item's number: the forges keep it in 32 bits, and read no larger one. */
export const forgeNumber = z
  .number()
  .int()
  .positive()
  .max(2 ** 31 - 1);

/** Called on a task: the orchestrator names it, an agent inside one may leave it out for its own. */
export const ON_TASK = {
  callers: ['orchestrator', 'task'],
  target: { taskId: 'taskId' },
  defaultTargetToSelf: true,
} as const satisfies {
  callers: readonly CallerKind[];
  target: { taskId: 'taskId' };
  defaultTargetToSelf: boolean;
};
