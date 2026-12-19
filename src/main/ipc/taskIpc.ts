import { handle } from './handle';
import { z } from 'zod';
import { knownTask } from './known';
import { createTaskInputSchema, deleteTaskOptionsSchema } from '@shared/ipc/contracts';
import { permissionModeSchema, taskEffortSchema, taskModelSchema } from '@shared/schemas/task';
import { TaskService } from '@main/services/tasks';
import { DatabaseService } from '@main/db';
import { messageAddresses, sessionLastActiveMs } from '@main/services/claude';

const launchOptionsSchema = z.strictObject({
  extraArgs: z.string().nullable().optional(),
  addDirs: z.array(z.string()).optional(),
  effort: taskEffortSchema.nullable().optional(),
  /** null keeps the saved value (TaskEnvChange). */
  env: z.record(z.string(), z.string().nullable()).optional(),
  denyInsteadOfPrompting: z.boolean().optional(),
});

const updateTaskInputSchema = z.strictObject({
  taskId: z.string(),
  patch: z.strictObject({
    name: z.string().trim().min(1).optional(),
    permissionMode: permissionModeSchema.optional(),
    model: taskModelSchema.optional(),
    favorite: z.boolean().optional(),
    protected: z.boolean().optional(),
    dashAccess: z.boolean().optional(),
    launchOptions: launchOptionsSchema.optional(),
  }),
});

/** A project's tasks from the task dialog and sidebar; TaskService does the lifecycle. */
export function registerTaskIpc(): void {
  handle('task:list', [z.string()], (_event, projectId) => {
    return { success: true, data: DatabaseService.getTasks(projectId) };
  });

  handle('task:reorder', [z.string(), z.array(z.string())], (_event, projectId, orderedTaskIds) => {
    DatabaseService.reorderTasks(projectId, orderedTaskIds);
    return { success: true };
  });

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

  handle('task:update', [updateTaskInputSchema], (_event, { taskId, patch }) => {
    return { success: true, data: TaskService.update(taskId, patch) };
  });

  // When the task's conversation last changed: its transcript's mtime.
  handle('task:lastActive', [z.string()], (_event, id) => {
    const task = knownTask(id);
    return { success: true, data: sessionLastActiveMs(task) };
  });

  // Read at the moment of copying: the socket changes whenever the session restarts.
  handle('task:messageAddresses', [z.string()], (_event, id) => {
    const task = knownTask(id);
    return { success: true, data: messageAddresses(task.jobId) };
  });
}
