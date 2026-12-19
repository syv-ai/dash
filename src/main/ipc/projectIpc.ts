import { handle } from './handle';
import { z } from 'zod';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { existsSync, mkdirSync } from 'fs';
import { join } from 'path';
import { deleteTaskOptionsSchema, projectInputSchema } from '@shared/ipc/contracts';
import { buildSourceCommand, GitService, RemoteError } from '@main/services/git';
import { DatabaseService } from '@main/db';
import { TelemetryService } from '@main/services/telemetry';
import { TaskService } from '@main/services/tasks';
import {
  expandUserPath,
  inspectPath,
  repoNameFromUrl,
  uniqueFolderName,
} from '@main/services/projects';

const execFileAsync = promisify(execFile);

export function registerProjectIpc(): void {
  handle('project:list', () => ({ success: true, data: DatabaseService.getProjects() }));

  handle('project:save', [projectInputSchema], (_event, project) => {
    const isNew = !project.id;
    const data = DatabaseService.saveProject(project);
    if (isNew) TelemetryService.capture('project_added', { source: 'ui' });
    return { success: true, data };
  });

  handle('project:delete', [z.string(), deleteTaskOptionsSchema], async (_event, id, options) => {
    await TaskService.deleteProject(id, options);
    return { success: true };
  });

  handle('project:archive', [z.string()], async (_event, id) => {
    await TaskService.archiveProject(id);
    return { success: true };
  });

  handle('project:restore', [z.string()], (_event, id) => {
    TaskService.restoreProject(id);
    return { success: true };
  });

  // What a path typed into the New Project dialog is: a repo, a folder, a folder
  // to create, or part of a project already.
  handle('project:inspectPath', [z.string().min(1).max(4096)], (_event, input) => {
    return { success: true, data: inspectPath(input, DatabaseService.getProjects()) };
  });

  // Non-interactive git clone into a chosen parent dir.
  handle(
    'project:clone',
    [z.looseObject({ url: z.string(), parentDir: z.string() })],
    async (_event, args) => {
      const parentDir = expandUserPath(args.parentDir);
      if (!existsSync(parentDir)) mkdirSync(parentDir, { recursive: true });
      const name = uniqueFolderName(parentDir, repoNameFromUrl(args.url));
      const { command } = buildSourceCommand('git', { url: args.url, parentDir, name });
      const [, ...rest] = command; // command[0] === 'git'
      await execFileAsync('git', rest, { timeout: 120000, maxBuffer: 10 * 1024 * 1024 }).catch(
        (e: unknown) => {
          throw RemoteError.of('Could not clone', e, { remote: args.url, op: 'clone' });
        },
      );
      return { success: true, data: { path: join(parentDir, name), name } };
    },
  );

  handle(
    'project:createEmpty',
    [z.looseObject({ parentDir: z.string(), name: z.string(), initGit: z.boolean() })],
    async (_event, args) => {
      const parentDir = expandUserPath(args.parentDir);
      if (!existsSync(parentDir)) mkdirSync(parentDir, { recursive: true });
      const name = uniqueFolderName(parentDir, args.name.trim() || 'project');
      const dest = join(parentDir, name);
      mkdirSync(dest, { recursive: true });
      if (args.initGit) await GitService.init(dest);
      return { success: true, data: { path: dest, name } };
    },
  );
}
