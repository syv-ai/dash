import { execFile } from 'child_process';
import { promisify } from 'util';
import { existsSync, mkdirSync } from 'fs';
import { join } from 'path';
import { projectContract } from '@shared/ipc/contracts';
import { implement } from './implement';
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
  implement(projectContract, {
    'project:list': () => DatabaseService.getProjects(),

    'project:save': (_event, project) => {
      const isNew = !project.id;
      const saved = DatabaseService.saveProject(project);
      if (isNew) TelemetryService.capture('project_added', { source: 'ui' });
      return saved;
    },

    'project:delete': (_event, id, options) => TaskService.deleteProject(id, options),
    'project:archive': (_event, id) => TaskService.archiveProject(id),
    'project:restore': (_event, id) => TaskService.restoreProject(id),

    // What a path typed into the New Project dialog is: a repo, a folder, a folder
    // to create, or part of a project already.
    'project:inspectPath': (_event, input) => inspectPath(input, DatabaseService.getProjects()),

    // Non-interactive git clone into a chosen parent dir.
    'project:clone': async (_event, args) => {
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
      return { path: join(parentDir, name), name };
    },

    'project:createEmpty': async (_event, args) => {
      const parentDir = expandUserPath(args.parentDir);
      if (!existsSync(parentDir)) mkdirSync(parentDir, { recursive: true });
      const name = uniqueFolderName(parentDir, args.name.trim() || 'project');
      const dest = join(parentDir, name);
      mkdirSync(dest, { recursive: true });
      if (args.initGit) await GitService.init(dest);
      return { path: dest, name };
    },
  });
}
