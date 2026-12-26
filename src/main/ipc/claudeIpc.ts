import { claudeContract } from '@shared/ipc/contracts';
import { implement } from './implement';
import { knownHome, knownProject, knownTask } from './known';
import {
  appHome,
  detectClaudeCli,
  homeOfProject,
  listAgents,
  listSlashCommands,
  readBypassAvailability,
  readCommitAttribution,
  redetectClaudeCli,
} from '@main/services/claude';
import { startHomeOf } from '@main/services/session';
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
    'claude:getAttribution': (_event, projectPath) =>
      readCommitAttribution(
        projectPath ? homeOfProject(knownProject({ path: projectPath }).id) : appHome(),
        projectPath,
      ),
    'claude:bypassAvailability': (_event, ask) => {
      if ('taskId' in ask) {
        const task = knownTask(ask.taskId);
        return readBypassAvailability(startHomeOf(task), task.path);
      }
      const project = knownProject({ path: ask.projectPath });
      const home = ask.account ? knownHome(ask.account) : homeOfProject(project.id);
      return readBypassAvailability(home, project.path);
    },
    'claude:listSlashCommands': (_event, { projectPath }) => {
      const project = knownProject({ path: projectPath });
      return listSlashCommands(homeOfProject(project.id), project.path);
    },
    'claude:listAgents': (_event, { projectPath, extraArgs }) => {
      const project = knownProject({ path: projectPath });
      return listAgents(homeOfProject(project.id), project.path, pluginDirsOf(extraArgs));
    },
  });
}
