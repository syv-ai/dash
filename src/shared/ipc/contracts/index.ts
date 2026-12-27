import { accountsContract } from './accounts';
import { adoContract } from './ado';
import { agentContract } from './agent';
import { appContract } from './app';
import { autoUpdateContract } from './autoUpdate';
import { claudeContract } from './claude';
import { claudeUpdateContract } from './claudeUpdate';
import { conversationContract } from './conversation';
import type { InvokeDef, SendDef } from './define';
import { devMemoryContract } from './devMemory';
import { diffCommentsContract } from './diffComments';
import { drawerTabsContract } from './drawerTabs';
import { editorContract } from './editor';
import { eventsContract } from './events';
import { gitContract } from './git';
import { githubContract } from './github';
import { issueContract } from './issue';
import { levelsContract } from './levels';
import { linksContract } from './links';
import { lspContract } from './lsp';
import { memoryContract } from './memory';
import { portsContract } from './ports';
import { prContract } from './pr';
import { prReviewContract } from './prReview';
import { projectContract } from './project';
import { ptyContract } from './pty';
import { scaffoldContract } from './scaffold';
import { serviceContract } from './service';
import { sessionContract } from './session';
import { settingsContract } from './settings';
import { systemHealthContract } from './systemHealth';
import { taskContract } from './task';
import { telemetryContract } from './telemetry';
import { tokenStatsContract } from './tokenStats';
import { usageContract } from './usage';
import { watchContract } from './watch';
import { wizardContract } from './wizard';
import { workspaceConfigContract } from './workspaceConfig';

// Values for main, which parses with the schemas; the renderer, the preload and
// src/types import types only, so no zod reaches the renderer's bundle.

/** Every channel the renderer invokes or sends, one domain's object each. */
export const contract = {
  ...accountsContract,
  ...adoContract,
  ...agentContract,
  ...appContract,
  ...autoUpdateContract,
  ...claudeContract,
  ...claudeUpdateContract,
  ...conversationContract,
  ...devMemoryContract,
  ...diffCommentsContract,
  ...drawerTabsContract,
  ...editorContract,
  ...eventsContract,
  ...gitContract,
  ...githubContract,
  ...issueContract,
  ...levelsContract,
  ...linksContract,
  ...lspContract,
  ...memoryContract,
  ...portsContract,
  ...prContract,
  ...prReviewContract,
  ...projectContract,
  ...ptyContract,
  ...scaffoldContract,
  ...serviceContract,
  ...sessionContract,
  ...settingsContract,
  ...systemHealthContract,
  ...taskContract,
  ...telemetryContract,
  ...tokenStatsContract,
  ...usageContract,
  ...watchContract,
  ...wizardContract,
  ...workspaceConfigContract,
};

export type Contract = typeof contract;

export type InvokeChannel = {
  [C in keyof Contract]: Contract[C] extends InvokeDef ? C : never;
}[keyof Contract];

export type SendChannel = {
  [C in keyof Contract]: Contract[C] extends SendDef ? C : never;
}[keyof Contract];

export {
  accountsContract,
  adoContract,
  agentContract,
  appContract,
  autoUpdateContract,
  claudeContract,
  claudeUpdateContract,
  conversationContract,
  devMemoryContract,
  diffCommentsContract,
  drawerTabsContract,
  editorContract,
  eventsContract,
  gitContract,
  githubContract,
  issueContract,
  levelsContract,
  linksContract,
  lspContract,
  memoryContract,
  portsContract,
  prContract,
  prReviewContract,
  projectContract,
  ptyContract,
  scaffoldContract,
  serviceContract,
  sessionContract,
  settingsContract,
  systemHealthContract,
  taskContract,
  telemetryContract,
  tokenStatsContract,
  usageContract,
  watchContract,
  wizardContract,
  workspaceConfigContract,
};
export { diffCommentMoveSchema } from './schemas';
export { mainSettingSchemas } from './settings';
export type { WatchKind, WatchTopic } from './watch';
/** @internal Test seam: a test declares its own channels. */
export { invoke, returns, send } from './define';
export type { ArgsIn, ArgsOut, DataOf, InvokeDef, ResponseOf, SendDef } from './define';
