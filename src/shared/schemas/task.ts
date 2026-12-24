import { z } from 'zod';
import { PERMISSION_MODES, TASK_MODELS } from '../types';
import { TASK_EFFORTS } from '../effort';
import { TAB_CHOICES, type TabChoices } from '../sidebarTabs';

/** Task launch settings as both the IPC handlers and the control API parse them. */

export const permissionModeSchema = z.enum(PERMISSION_MODES);

export const taskModelSchema = z.enum(TASK_MODELS);

export const taskEffortSchema = z.enum(TASK_EFFORTS);

const tabChoiceSchema = z.enum(TAB_CHOICES).optional();

/** Which of the task sidebar's tabs a task or a project shows or hides. */
export const tabChoicesSchema = z.strictObject({
  history: tabChoiceSchema,
  agent: tabChoiceSchema,
  issues: tabChoiceSchema,
  prs: tabChoiceSchema,
}) satisfies z.ZodType<TabChoices>;

/** An `--agent` name: one argv word, never a flag. */
export const agentNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(300)
  .refine((n) => !n.startsWith('-') && !/\s/.test(n), 'must be an agent name');
