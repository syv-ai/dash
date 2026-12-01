import { ipcMain } from 'electron';
import { TelemetryService } from '@main/services/telemetry';
import { instrumentIpcHandlers } from './instrumentIpc';
import { registerAppIpc } from './appIpc';
import type { ControlPort, LinksPort } from './ports';
import { registerDbIpc } from './dbIpc';
import { registerSettingsIpc } from './settingsIpc';
import { registerTaskIpc } from './taskIpc';
import { registerPtyIpc } from './ptyIpc';
import { gitWatch, registerGitIpc } from './gitIpc';
import { registerGithubIpc } from './githubIpc';
import { registerAutoUpdateIpc } from './autoUpdateIpc';
import { registerClaudeUpdateIpc } from './claudeUpdateIpc';
import { registerAzureDevOpsIpc } from './azureDevOpsIpc';
import { registerTelemetryIpc } from './telemetryIpc';
import { registerSessionIpc } from './sessionIpc';
import { registerEditorIpc, treeWatch } from './editorIpc';
import { registerDiffCommentsIpc } from './diffCommentsIpc';
import { registerReviewIpc } from './reviewIpc';
import { registerTokenStatsIpc } from './tokenStatsIpc';
import { portsWatch, registerPortsIpc } from './portsIpc';
import { drawerTabsWatch, registerDrawerTabsIpc } from './drawerTabsIpc';
import { registerWorkspaceConfigIpc } from './workspaceConfigIpc';
import { registerProjectSourceIpc } from './projectSourceIpc';
import { registerMemoryIpc } from './memoryIpc';
import { registerAgentIpc, scratchpadWatch } from './agentIpc';
import { registerLinksIpc } from './linksIpc';
import { registerLspIpc } from './lspIpc';
import { registerSlashCommandIpc } from './slashCommandIpc';
import { healthWatch, registerSystemHealthIpc } from './systemHealthIpc';
import { registerWatchIpc } from './watchIpc';
import { registerSnapshotIpc } from './snapshotIpc';
import { registerDevMemoryIpc } from './devMemoryIpc';

export function registerAllIpc(ports: { control: ControlPort; links: LinksPort }): void {
  // First, so every handler below reports its failures (docs/telemetry.md).
  instrumentIpcHandlers(ipcMain, {
    failure: (channel, code) => TelemetryService.captureIpcFailure(channel, code),
    exception: (err, channel) => TelemetryService.captureException(err, { source: 'ipc', channel }),
  });
  registerAppIpc(ports.control);
  registerSettingsIpc(ports);
  registerDbIpc();
  registerTaskIpc();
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
  registerReviewIpc();
  registerTokenStatsIpc();
  registerPortsIpc(ports.links);
  registerDrawerTabsIpc();
  registerWorkspaceConfigIpc();
  registerProjectSourceIpc();
  registerMemoryIpc();
  registerAgentIpc();
  registerLinksIpc(ports.links);
  registerLspIpc();
  registerSlashCommandIpc();
  registerSystemHealthIpc();
  registerSnapshotIpc();
  registerDevMemoryIpc();
  registerWatchIpc({
    scratchpad: scratchpadWatch,
    git: gitWatch,
    tree: treeWatch,
    ports: portsWatch,
    drawerTabs: drawerTabsWatch,
    health: healthWatch,
  });
}
export type { ControlPort } from './ports';
export { registerServicesIpc } from './servicesIpc';
export { cleanupWizardsAtBoot, registerWizardIpc } from './wizardIpc';
