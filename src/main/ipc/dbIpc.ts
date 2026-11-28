import { handle } from './handle';
import { z } from 'zod';
import { errorResponse } from './validate';
import { deleteTaskOptionsSchema, projectInputSchema, taskInputSchema } from './schemas';
import { DatabaseService } from '@main/db';
import { TelemetryService } from '@main/services/telemetry';
import { stopTaskSession } from '@main/services/session';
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
    // Every live session in the project sleeps (`claude stop`), as with an
    // archived task; tasks keep their own archived state, so restoring the
    // project brings it back as it was.
    const live = DatabaseService.getTasks(id).filter((t) => t.jobId && !t.archivedAt);
    await Promise.all(
      live.map((t) =>
        stopTaskSession(t.id, 'project_archived').catch((err) =>
          console.warn(`[db:archiveProject] session stop failed for ${t.name}:`, err),
        ),
      ),
    );
    DatabaseService.setProjectArchived(id, true);
    TelemetryService.capture('project_archived');
    return { success: true };
  });

  handle('db:restoreProject', [z.string()], (_event, id) => {
    DatabaseService.setProjectArchived(id, false);
    TelemetryService.capture('project_restored');
    return { success: true };
  });

  // ── Tasks ────────────────────────────────────────────────

  handle('db:getTasks', [z.string()], (_event, projectId) => {
    const data = DatabaseService.getTasks(projectId);
    return { success: true, data };
  });

  handle('db:saveTask', [taskInputSchema], (_event, task) => {
    // Updates only: a new task goes through task:create (TaskService), which
    // owns the creation side effects (ports, telemetry, first prompt).
    if (!task.id) throw new Error('db:saveTask updates an existing task; use task:create');
    const data = DatabaseService.saveTask(task);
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

  // ── Conversations ────────────────────────────────────────

  handle('db:getConversations', [z.string()], (_event, taskId) => {
    const data = DatabaseService.getConversations(taskId);
    return { success: true, data };
  });

  handle('db:getOrCreateDefaultConversation', [z.string()], (_event, taskId) => {
    const data = DatabaseService.getOrCreateDefaultConversation(taskId);
    return { success: true, data };
  });
}
