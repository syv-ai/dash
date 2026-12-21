import { execFile } from 'child_process';
import { promisify } from 'util';
import { existsSync, mkdirSync } from 'fs';
import { join } from 'path';
import { projectContract } from '@shared/ipc/contracts';
import { implement } from './implement';
import { buildSourceCommand, initGitRepo, RemoteError } from '@main/services/git';
import { databaseService } from '@main/db';
import { telemetryService } from '@main/services/telemetry';
import { archiveProject, deleteProject, restoreProject } from '@main/services/tasks';
import {
  expandUserPath,
  inspectPath,
  repoNameFromUrl,
  uniqueFolderName,
} from '@main/services/projects';

const execFileAsync = promisify(execFile);

export function registerProjectIpc(): void {
  implement(projectContract, {
    'project:list': () => databaseService.getListedProjects(),

    'project:save': (_event, project) => {
      const isNew = !project.id;
      const saved = databaseService.saveProject(project);
      if (isNew) telemetryService.capture('project_added', { source: 'ui' });
      return saved;
    },

    'project:delete': (_event, id, options) => deleteProject(id, options),
    'project:archive': (_event, id) => archiveProject(id),
    'project:restore': (_event, id) => restoreProject(id),

    // What a path typed into the New Project dialog is: a repo, a folder, a folder
    // to create, or part of a project already.
    'project:inspectPath': (_event, input) =>
      inspectPath(input, databaseService.getListedProjects()),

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
      if (args.initGit) await initGitRepo(dest);
      return { path: dest, name };
    },
  });
}
