import { z } from 'zod';
import { PERMISSION_MODES } from '../types';
import { TASK_EFFORTS } from '../effort';

/** Task launch settings as both the IPC handlers and the control API parse them. */

export const permissionModeSchema = z.enum(PERMISSION_MODES);

export const taskModelSchema = z.enum(['default', 'opus', 'sonnet', 'haiku', 'fable']);

export const taskEffortSchema = z.enum(TASK_EFFORTS);

/** An `--agent` name: one argv word, never a flag. */
export const agentNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(300)
  .refine((n) => !n.startsWith('-') && !/\s/.test(n), 'must be an agent name');
