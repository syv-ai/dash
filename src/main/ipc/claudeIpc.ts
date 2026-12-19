import { claudeContract } from '@shared/ipc/contracts';
import { implement } from './implement';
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

export function registerClaudeIpc(): void {
  implement(claudeContract, {
    'claude:detect': async (_event, args) => {
      // Await the startup probe so an early call can't observe the pre-probe
      // "not installed" placeholder.
      const cache = await (args?.refresh ? redetectClaudeCli() : detectClaudeCli());
      const { describeUnsupportedClaude, MIN_CLAUDE_VERSION } =
        await import('@main/services/claude');
      const unsupportedReason = describeUnsupportedClaude(cache);
      return {
        ...cache,
        minVersion: MIN_CLAUDE_VERSION,
        supported: unsupportedReason === null,
        unsupportedReason,
      };
    },
    'claude:getAttribution': (_event, projectPath) => readCommitAttribution(projectPath),
    // Keyed by folder, so a task not made yet (the New task dialog) asks for its project's.
    'claude:bypassAvailability': (_event, cwd) => readBypassAvailability(cwd),
    'claude:listSlashCommands': (_event, { projectPath }) =>
      listSlashCommands(knownProject({ path: projectPath }).path),
    'claude:listAgents': (_event, { projectPath, extraArgs }) =>
      listAgents(knownProject({ path: projectPath }).path, pluginDirsOf(extraArgs)),
  });
}
