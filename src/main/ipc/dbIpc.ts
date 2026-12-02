import { handle } from './handle';
import { z } from 'zod';
import { errorResponse } from './validate';
import { deleteTaskOptionsSchema, projectInputSchema } from './schemas';
import { DatabaseService } from '@main/db';
import { TelemetryService } from '@main/services/telemetry';
import { TaskService } from '@main/services/tasks';

export function registerDbIpc(): void {
  // ── Projects ─────────────────────────────────────────────

  handle('db:getProjects', () => {
    try {
      const data = DatabaseService.getProjects();
      return { success: true, data };
    } catch (error) {
      return errorResponse(error);
    }
  });

  handle('db:saveProject', [projectInputSchema], (_event, project) => {
    const isNew = !project.id;
    const data = DatabaseService.saveProject(project);
    if (isNew) TelemetryService.capture('project_added', { source: 'ui' });
    return { success: true, data };
  });

  handle('db:deleteProject', [z.string(), deleteTaskOptionsSchema], async (_event, id, options) => {
    await TaskService.deleteProject(id, options);
    return { success: true };
  });

  handle('db:archiveProject', [z.string()], async (_event, id) => {
    await TaskService.archiveProject(id);
    return { success: true };
  });

  handle('db:restoreProject', [z.string()], (_event, id) => {
    TaskService.restoreProject(id);
    return { success: true };
  });

  // ── Tasks ────────────────────────────────────────────────

  handle('db:getTasks', [z.string()], (_event, projectId) => {
    const data = DatabaseService.getTasks(projectId);
    return { success: true, data };
  });

  handle(
    'db:reorderTasks',
    [z.looseObject({ projectId: z.string(), orderedTaskIds: z.array(z.string()) })],
    (_event, args) => {
      DatabaseService.reorderTasks(args.projectId, args.orderedTaskIds);
      return { success: true };
    },
  );
}
