import { app, ipcMain } from 'electron';
import { contract } from '@shared/ipc/contracts';
import { registerNames, telemetryService } from '@main/services/telemetry';
import { instrumentIpcHandlers } from './instrumentIpc';
import { reportKeys } from './reportKey';
import { registerAppIpc } from './appIpc';
import type { ControlPort, ConversationsPort, LinksPort, MenuPort } from './ports';
import { registerProjectIpc } from './projectIpc';
import { registerScaffoldIpc } from './scaffoldIpc';
import { registerSettingsIpc } from './settingsIpc';
import { registerTaskIpc } from './taskIpc';
import { registerPtyIpc } from './ptyIpc';
import { gitWatch, registerGitIpc } from './gitIpc';
import { registerGithubIpc } from './githubIpc';
import { registerIssueIpc } from './issueIpc';
import { registerAutoUpdateIpc } from './autoUpdateIpc';
import { registerClaudeUpdateIpc } from './claudeUpdateIpc';
import { registerAccountsIpc } from './accountsIpc';
import { registerAdoIpc } from './adoIpc';
import { registerTelemetryIpc } from './telemetryIpc';
import { registerSessionIpc } from './sessionIpc';
import { registerEditorIpc, treeWatch } from './editorIpc';
import { registerDiffCommentsIpc } from './diffCommentsIpc';
import { registerPrIpc } from './prIpc';
import { registerPrReviewIpc } from './prReviewIpc';
import { registerTokenStatsIpc } from './tokenStatsIpc';
import { registerUsageIpc } from './usageIpc';
import { portsWatch, registerPortsIpc } from './portsIpc';
import { drawerTabsWatch, registerDrawerTabsIpc } from './drawerTabsIpc';
import { registerWorkspaceConfigIpc } from './workspaceConfigIpc';
import { registerMemoryIpc } from './memoryIpc';
import { registerAgentIpc, scratchpadWatch } from './agentIpc';
import { registerLevelsIpc } from './levelsIpc';
import { registerLinksIpc } from './linksIpc';
import { registerLspIpc } from './lspIpc';
import { registerClaudeIpc } from './claudeIpc';
import { healthWatch, registerSystemHealthIpc } from './systemHealthIpc';
import { conversationWatch, registerConversationIpc } from './conversationIpc';
import { registerWatchIpc } from './watchIpc';
import { registerEventsIpc } from './eventsIpc';
import { registerWizardIpc } from './wizardIpc';
import { registerServiceIpc } from './serviceIpc';
import { registerDevMemoryIpc } from './devMemoryIpc';

export function registerAllIpc(ports: {
  control: ControlPort;
  links: LinksPort;
  menu: MenuPort;
  conversations: ConversationsPort;
}): void {
  registerNames('channel', reportKeys(Object.keys(contract)));
  // First, so every handler below reports its failures (docs/telemetry.md).
  instrumentIpcHandlers(ipcMain, {
    failure: (channel, code) => telemetryService.captureIpcFailure(channel, code),
    exception: (err, channel) => telemetryService.captureException(err, { source: 'ipc', channel }),
  });
  registerAppIpc(ports);
  registerSettingsIpc(ports);
  registerProjectIpc();
  registerScaffoldIpc();
  registerTaskIpc(ports);
  registerPtyIpc();
  registerGitIpc();
  registerGithubIpc();
  registerIssueIpc();
  registerAutoUpdateIpc();
  registerClaudeUpdateIpc();
  registerAccountsIpc();
  registerAdoIpc();
  registerTelemetryIpc();
  registerSessionIpc();
  registerEditorIpc();
  registerDiffCommentsIpc();
  registerPrIpc();
  registerPrReviewIpc();
  registerTokenStatsIpc();
  registerUsageIpc();
  registerPortsIpc(ports.links);
  registerDrawerTabsIpc();
  registerWorkspaceConfigIpc();
  registerMemoryIpc();
  registerAgentIpc();
  registerLevelsIpc();
  registerLinksIpc(ports.links);
  registerLspIpc();
  registerClaudeIpc();
  registerSystemHealthIpc();
  registerConversationIpc();
  registerEventsIpc();
  registerWatchIpc({
    scratchpad: scratchpadWatch,
    git: gitWatch,
    tree: treeWatch,
    ports: portsWatch,
    drawerTabs: drawerTabsWatch,
    conversation: conversationWatch,
    health: healthWatch,
  });
  registerWizardIpc();
  registerServiceIpc();
  // The memory log is a dev tool for finding causes, never in a packaged build.
  if (!app.isPackaged) registerDevMemoryIpc();
}
export type { ControlPort } from './ports';
export { cleanupWizardsAtBoot } from './wizardIpc';
