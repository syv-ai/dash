import { handle } from './handle';
import { z } from 'zod';
import type { ClaudeCliInfo } from '@shared/claude';
import { knownProject } from './known';
import {
  detectClaudeCli,
  listAgents,
  listSlashCommands,
  readBypassAvailability,
  readCommitAttribution,
  redetectClaudeCli,
} from '@main/services/claude';
import { pluginDirsOf } from '@shared/pluginDirs';

const argsSchema = z.object({ projectPath: z.string().min(1) });
const agentsArgsSchema = argsSchema.extend({ extraArgs: z.string().optional() });

/** The Claude Code CLI as Dash reads it: its detection, its settings, and what a project's sessions can run. */
export function registerClaudeIpc(): void {
  handle(
    'claude:detect',
    [z.object({ refresh: z.boolean().optional() }).optional()],
    async (_event, args) => {
      // Await the startup probe so an early call can't observe the pre-probe
      // "not installed" placeholder; `refresh` re-runs it after an install/update.
      const cache = await (args?.refresh ? redetectClaudeCli() : detectClaudeCli());
      const { describeUnsupportedClaude, MIN_CLAUDE_VERSION } =
        await import('@main/services/claude');
      const unsupportedReason = describeUnsupportedClaude(cache);
      const data: ClaudeCliInfo = {
        ...cache,
        minVersion: MIN_CLAUDE_VERSION,
        supported: unsupportedReason === null,
        unsupportedReason,
      };
      return { success: true, data };
    },
  );

  handle('claude:getAttribution', [z.string().optional()], async (_event, projectPath) => ({
    success: true,
    data: await readCommitAttribution(projectPath),
  }));

  // Keyed by folder, so a task not made yet (the New task dialog) asks for its
  // project's. Read per ask: a settings file can change while Dash runs.
  handle('claude:bypassAvailability', [z.string().min(1)], async (_event, cwd) => {
    return { success: true, data: await readBypassAvailability(cwd) };
  });

  // The New task dialog's `/` menu: what one of Dash's projects' sessions can use.
  handle('claude:listSlashCommands', [argsSchema], async (_event, { projectPath }) => ({
    success: true,
    data: await listSlashCommands(knownProject({ path: projectPath }).path),
  }));

  // `extraArgs`: the new task's (the project's default), whose --plugin-dir
  // plugins it can run agents of too.
  handle('claude:listAgents', [agentsArgsSchema], async (_event, { projectPath, extraArgs }) => ({
    success: true,
    data: await listAgents(knownProject({ path: projectPath }).path, pluginDirsOf(extraArgs)),
  }));
}
