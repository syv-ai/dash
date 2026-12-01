import { handle } from './handle';
import { z } from 'zod';
import { knownProject } from './known';
import { listAgents, listSlashCommands } from '@main/services/claude';
import { pluginDirsOf } from '@shared/pluginDirs';

const argsSchema = z.object({ projectPath: z.string().min(1) });
const agentsArgsSchema = argsSchema.extend({ extraArgs: z.string().optional() });

/** The New task dialog's `/` menu and Agent picker: what one of Dash's projects' sessions can use. */
export function registerSlashCommandIpc(): void {
  handle('slashCommands:list', [argsSchema], async (_event, { projectPath }) => ({
    success: true,
    data: await listSlashCommands(knownProject({ path: projectPath }).path),
  }));

  // `extraArgs`: the new task's (the project's default), whose --plugin-dir
  // plugins it can run agents of too.
  handle('agents:list', [agentsArgsSchema], async (_event, { projectPath, extraArgs }) => ({
    success: true,
    data: await listAgents(knownProject({ path: projectPath }).path, pluginDirsOf(extraArgs)),
  }));
}
