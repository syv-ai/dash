import { ipcMain } from 'electron';
import { TelemetryService } from '@main/services/telemetry';
import { instrumentIpcHandlers } from './instrumentIpc';
import { registerAppIpc, type AppControlPort } from './appIpc';
import { registerDbIpc } from './dbIpc';
import { registerTaskIpc } from './taskIpc';
import { registerWorktreeIpc } from './worktreeIpc';
import { registerPtyIpc } from './ptyIpc';
import { registerGitIpc } from './gitIpc';
import { registerGithubIpc } from './githubIpc';
import { registerAutoUpdateIpc } from './autoUpdateIpc';
import { registerClaudeUpdateIpc } from './claudeUpdateIpc';
import { registerAzureDevOpsIpc } from './azureDevOpsIpc';
import { registerTelemetryIpc } from './telemetryIpc';
import { registerSessionIpc } from './sessionIpc';
import { registerEditorIpc } from './editorIpc';
import { registerDiffCommentsIpc } from './diffCommentsIpc';
import { registerPrReviewIpc } from './prReviewIpc';
import { registerTokenStatsIpc } from './tokenStatsIpc';
import { registerPortsIpc } from './portsIpc';
import { registerDrawerTabsIpc } from './drawerTabsIpc';
import { registerWorkspaceConfigIpc } from './workspaceConfigIpc';
import { registerProjectSourceIpc } from './projectSourceIpc';
import { registerMemoryIpc } from './memoryIpc';
import { registerAgentIpc } from './agentIpc';
import { registerLspIpc } from './lspIpc';
import { registerSlashCommandIpc } from './slashCommandIpc';
import { registerSystemHealthIpc } from './systemHealthIpc';

export function registerAllIpc(ports: { control?: AppControlPort } = {}): void {
  // First, so every handler below reports its failures (docs/telemetry.md).
  instrumentIpcHandlers(ipcMain, {
    failure: (channel, code) => TelemetryService.captureIpcFailure(channel, code),
    exception: (err, channel) => TelemetryService.captureException(err, { source: 'ipc', channel }),
  });
  registerAppIpc(ports.control);
  registerDbIpc();
  registerTaskIpc();
  registerWorktreeIpc();
  registerPtyIpc();
  registerGitIpc();
  registerGithubIpc();
  registerAutoUpdateIpc();
  registerClaudeUpdateIpc();
  registerAzureDevOpsIpc();
  registerTelemetryIpc();
  registerSessionIpc();
  registerEditorIpc();
  registerDiffCommentsIpc();
  registerPrReviewIpc();
  registerTokenStatsIpc();
  registerPortsIpc();
  registerDrawerTabsIpc();
  registerWorkspaceConfigIpc();
  registerProjectSourceIpc();
  registerMemoryIpc();
  registerAgentIpc();
  registerLspIpc();
  registerSlashCommandIpc();
  registerSystemHealthIpc();
}
export type { AppControlPort } from './appIpc';
export { registerServicesIpc } from './servicesIpc';
export { cleanupWizardsAtBoot, registerWizardIpc } from './wizardIpc';
