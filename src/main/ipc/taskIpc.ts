import { handle } from './handle';
import { z } from 'zod';
import { IpcError } from './validate';
import { createTaskInputSchema, deleteTaskOptionsSchema } from './schemas';
import { taskEffortSchema } from '@shared/schemas/task';
import { TaskService, taskEvents } from '@main/services/tasks';
import { DatabaseService } from '@main/db';
import {
  messageAddresses,
  sessionLastActiveMs,
  readBypassAvailability,
} from '@main/services/claude';
import { launchOptionsProblem } from '@shared/launchOptions';

const launchOptionsInputSchema = z.object({
  taskId: z.string(),
  extraArgs: z.string().nullable().optional(),
  addDirs: z.array(z.string()).optional(),
  effort: taskEffortSchema.nullable().optional(),
  /** null keeps the saved value (TaskEnvChange). */
  env: z.record(z.string(), z.string().nullable()).optional(),
  denyInsteadOfPrompting: z.boolean().optional(),
});

/** Task lifecycle from the task dialog and sidebar; TaskService does the work. */
export function registerTaskIpc(): void {
  handle('task:create', [createTaskInputSchema], async (_event, input) => {
    // The pane that mounts next starts the session (and runs the trust
    // prompt if the folder needs it).
    const data = await TaskService.create(input, { startSession: false, source: 'ui' });
    return { success: true, data };
  });

  handle(
    'task:delete',
    [z.string(), deleteTaskOptionsSchema.optional()],
    async (_event, id, options) => {
      await TaskService.delete(id, options ?? {});
      return { success: true };
    },
  );

  handle('task:archive', [z.string()], async (_event, id) => {
    await TaskService.archive(id);
    return { success: true };
  });

  handle('task:restore', [z.string()], async (_event, id) => {
    await TaskService.restore(id);
    return { success: true };
  });

  // Only the flag: the renderer restarts a running session afterwards, and the
  // session start writes or drops its dashctl access (taskAccess.ts).
  handle(
    'task:setDashAccess',
    [z.looseObject({ taskId: z.string(), enabled: z.boolean() })],
    (_event, input) => {
      const task = DatabaseService.getTask(input.taskId);
      if (!task) throw new IpcError(`Task not found: ${input.taskId}`, 'NOT_FOUND');
      DatabaseService.setTaskDashAccess(input.taskId, input.enabled);
      taskEvents.emitChanged(task.projectId);
      return { success: true, data: DatabaseService.getTask(input.taskId) };
    },
  );

  // Only the options: the renderer restarts a running session afterwards
  // (changeSessionSetting), and the next dispatch passes them.
  handle('task:setLaunchOptions', [launchOptionsInputSchema], (_event, { taskId, ...options }) => {
    const task = DatabaseService.getTask(taskId);
    if (!task) throw new IpcError(`Task not found: ${taskId}`, 'NOT_FOUND');
    const problem = launchOptionsProblem(options);
    if (problem) throw new IpcError(problem, 'VALIDATION');
    DatabaseService.setTaskLaunchOptions(taskId, options);
    taskEvents.emitChanged(task.projectId);
    return { success: true, data: DatabaseService.getTask(taskId) };
  });

  // Keyed by folder, so a task not made yet (the New task dialog) asks for its
  // project's. Read per ask: a settings file can change while Dash runs.
  handle('claude:bypassAvailability', [z.string().min(1)], async (_event, cwd) => {
    return { success: true, data: await readBypassAvailability(cwd) };
  });

  handle(
    'task:setFavorite',
    [z.looseObject({ taskId: z.string(), favorite: z.boolean() })],
    (_event, input) => {
      const task = DatabaseService.getTask(input.taskId);
      if (!task) throw new IpcError(`Task not found: ${input.taskId}`, 'NOT_FOUND');
      DatabaseService.setTaskFavorite(input.taskId, input.favorite);
      taskEvents.emitChanged(task.projectId);
      return { success: true, data: DatabaseService.getTask(input.taskId) };
    },
  );

  // Only the flag: it takes effect at the next archive or delete over dashctl.
  handle(
    'task:setProtected',
    [z.looseObject({ taskId: z.string(), protected: z.boolean() })],
    (_event, input) => {
      const task = DatabaseService.getTask(input.taskId);
      if (!task) throw new IpcError(`Task not found: ${input.taskId}`, 'NOT_FOUND');
      DatabaseService.setTaskProtected(input.taskId, input.protected);
      taskEvents.emitChanged(task.projectId);
      return { success: true, data: DatabaseService.getTask(input.taskId) };
    },
  );

  // When the task's conversation last changed: its transcript's mtime.
  handle('task:lastActive', [z.string()], (_event, id) => {
    const task = DatabaseService.getTask(id);
    if (!task) throw new IpcError(`Task not found: ${id}`, 'NOT_FOUND');
    return { success: true, data: sessionLastActiveMs(task) };
  });

  // Read at the moment of copying: the socket changes whenever the session restarts.
  handle('task:messageAddresses', [z.string()], (_event, id) => {
    const task = DatabaseService.getTask(id);
    if (!task) throw new IpcError(`Task not found: ${id}`, 'NOT_FOUND');
    return { success: true, data: messageAddresses(task.jobId) };
  });
}
