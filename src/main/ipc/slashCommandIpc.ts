import { handle } from './handle';
import { z } from 'zod';
import { IpcError } from './validate';
import { DatabaseService } from '@main/db';
import { listAgents, listSlashCommands } from '@main/services/claude';
import { pluginDirsOf } from '@shared/pluginDirs';

const argsSchema = z.object({ projectPath: z.string().min(1) });
const agentsArgsSchema = argsSchema.extend({ extraArgs: z.string().optional() });

/** The path, if it is one of Dash's projects; else an IpcError. */
function dashProject(channel: string, projectPath: string): string {
  if (!DatabaseService.getProjects().some((p) => p.path === projectPath)) {
    throw new IpcError(
      `Invalid IPC arguments for ${channel}: projectPath is not a Dash project`,
      'VALIDATION',
    );
  }
  return projectPath;
}

/** The New task dialog's `/` menu and Agent picker: what one of Dash's projects' sessions can use. */
export function registerSlashCommandIpc(): void {
  handle('slashCommands:list', [argsSchema], async (_event, { projectPath }) => ({
    success: true,
    data: await listSlashCommands(dashProject('slashCommands:list', projectPath)),
  }));

  // `extraArgs`: the new task's (the project's default), whose --plugin-dir
  // plugins it can run agents of too.
  handle('agents:list', [agentsArgsSchema], async (_event, { projectPath, extraArgs }) => ({
    success: true,
    data: await listAgents(dashProject('agents:list', projectPath), pluginDirsOf(extraArgs)),
  }));
}
