import { z } from 'zod';
import {
  permissionModeSchema,
  tabChoicesChangeSchema,
  taskEffortSchema,
  taskModelSchema,
} from '../../schemas/task';
import {
  TASKS_UNDER_CHOICES,
  type CreateTaskResult,
  type LinkedItemsShortfall,
  type MoveAnswer,
  type StoredTask,
  type Task,
  type TaskMessageAddresses,
} from '../../types';
import type { Orchestrator } from '../../orchestrator';
import { invoke, returns, type DomainContract } from './define';
import { createTaskInputSchema, deleteTaskOptionsSchema } from './schemas';

const launchOptionsSchema = z.strictObject({
  extraArgs: z.string().nullable().optional(),
  addDirs: z.array(z.string()).optional(),
  effort: taskEffortSchema.nullable().optional(),
  /** null keeps the saved value (TaskEnvChange). */
  env: z.record(z.string(), z.string().nullable()).optional(),
  denyInsteadOfPrompting: z.boolean().optional(),
});

/** A `TaskPatch` for one task; unknown keys are refused rather than dropped. */
const updateTaskInputSchema = z.strictObject({
  taskId: z.string(),
  patch: z.strictObject({
    name: z.string().trim().min(1).optional(),
    permissionMode: permissionModeSchema.optional(),
    model: taskModelSchema.optional(),
    favorite: z.boolean().optional(),
    protected: z.boolean().optional(),
    dashAccess: z.boolean().optional(),
    parentTaskId: z.string().nullable().optional(),
    sidebarTabs: tabChoicesChangeSchema.optional(),
    showConversation: z.boolean().nullable().optional(),
    launchOptions: launchOptionsSchema.optional(),
  }),
});

/** A project's tasks: their order, lifecycle through main's taskLifecycle, and a task's flags and launch options. */
export const taskContract = {
  'task:list': invoke([z.string()], returns<StoredTask[]>()),
  'task:reorder': invoke([z.string(), z.array(z.string())]),
  /** Create a task through main's createTask (worktree, row, ports, first prompt). Main reads
   *  each linked work item again by its id and links it as read, or as sent without its text
   *  where the read fails, and leaves out one that isn't the project's; a GitHub issue links as sent. */
  'task:create': invoke(
    [createTaskInputSchema],
    returns<CreateTaskResult & LinkedItemsShortfall>(),
  ),
  'task:delete': invoke([z.string(), deleteTaskOptionsSchema.optional()]),
  /** A main task with open tasks under it is refused without a choice for them. */
  'task:archive': invoke([
    z.string(),
    z.object({ tasksUnder: z.enum(TASKS_UNDER_CHOICES) }).optional(),
  ]),
  'task:restore': invoke([z.string()]),
  /** Drop the prompt that waits for the task's next start (`pendingPrompt`); false when none did any more. */
  'task:dropPendingPrompt': invoke(
    [z.object({ taskId: z.string() })],
    returns<{ dropped: boolean }>(),
  ),
  /** Change a task's flags and launch options; returns the updated task. A running
   *  session picks up Dash access and launch options when it restarts. */
  'task:update': invoke([updateTaskInputSchema], returns<Task>()),
  /**
   * Move a task's conversation to another account and go on with it there: the
   * person's own choice for that one task, which they have confirmed. A failure
   * of one that waited for a turn's end is main's to tell. `from` is the
   * account they saw it on: asked for that one, a move that waits or has begun
   * is called off, if there is time.
   */
  'task:moveConversation': invoke(
    [
      z.object({
        taskId: z.string().min(1),
        accountId: z.string().min(1),
        from: z.string().min(1),
      }),
    ],
    returns<MoveAnswer>(),
  ),
  /** Where SendMessage reaches the task's live session; null when it is not running. */
  'task:messageAddresses': invoke([z.string()], returns<TaskMessageAddresses | null>()),
  /** When each task's conversation last changed (epoch ms), by id: null before it
   *  has one; a task Dash doesn't have is left out. One read for a whole list. */
  'task:lastActive': invoke([z.array(z.string())], returns<Record<string, number | null>>()),
  /** Dash's orchestrator and its built-in project, which no list holds; null
   *  when Dash has none (its boot-time setup failed, or a run on another
   *  build's data). A change to it is a `task:changed` naming its project. */
  'task:orchestrator': invoke([], returns<Orchestrator | null>()),
  /** The command the task's next start runs, as argv (Settings shows the
   *  orchestrator's), with drafts in place of the saved extra arguments and
   *  appended system prompt. */
  'task:invocation': invoke(
    [
      z.object({
        taskId: z.string(),
        extraArgs: z.string().nullable().optional(),
        appendSystemPrompt: z.string().optional(),
      }),
    ],
    returns<string[]>(),
  ),
} satisfies DomainContract<'task'>;
