import * as path from 'path';
import { databaseService } from '@main/db';
import { resolveMemoryDir } from '@main/services/memory';
import { scratchpadWatcher } from '@main/services/claude';

/**
 * The folders a task's editor may open besides its worktree: Claude
 * Code's own folders for that task, the session's scratchpad and the
 * project's memory. The renderer names such a file by its absolute path
 * beside the worktree's `cwd`; main works these folders out from the tasks
 * at `cwd` and refuses any other. No task at `cwd`, none.
 */
export async function outsideRoots(cwd: string): Promise<string[]> {
  const tasks = databaseService.getTasksByPath(path.resolve(cwd));
  if (tasks.length === 0) return [];
  const projects = databaseService.getProjects();
  const roots = await Promise.all(
    tasks.map(async (task) => {
      const project = projects.find((p) => p.id === task.projectId);
      return [
        scratchpadWatcher.dirFor(task.id),
        project ? await resolveMemoryDir(project.path) : null,
      ];
    }),
  );
  return [...new Set(roots.flat().filter((r): r is string => r !== null))];
}
