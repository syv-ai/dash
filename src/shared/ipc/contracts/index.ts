import { agentContract } from './agent';
import { autoUpdateContract } from './autoUpdate';
import { claudeContract } from './claude';
import { claudeUpdateContract } from './claudeUpdate';
import type { InvokeDef, SendDef } from './define';
import { devMemoryContract } from './devMemory';
import { eventsContract } from './events';
import { githubContract } from './github';
import { linksContract } from './links';
import { lspContract } from './lsp';
import { memoryContract } from './memory';
import { portsContract } from './ports';
import { serviceContract } from './service';
import { settingsContract } from './settings';
import { systemHealthContract } from './systemHealth';
import { telemetryContract } from './telemetry';
import { tokenStatsContract } from './tokenStats';
import { watchContract } from './watch';
import { wizardContract } from './wizard';
import { workspaceConfigContract } from './workspaceConfig';

// Values for main, which parses with the schemas; the renderer, the preload and
// src/types import types only, so no zod reaches the renderer's bundle.

/** Every channel the renderer invokes or sends, one domain's object each. */
export const contract = {
  ...agentContract,
  ...autoUpdateContract,
  ...claudeContract,
  ...claudeUpdateContract,
  ...devMemoryContract,
  ...eventsContract,
  ...githubContract,
  ...linksContract,
  ...lspContract,
  ...memoryContract,
  ...portsContract,
  ...serviceContract,
  ...settingsContract,
  ...systemHealthContract,
  ...telemetryContract,
  ...tokenStatsContract,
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
  agentContract,
  autoUpdateContract,
  claudeContract,
  claudeUpdateContract,
  devMemoryContract,
  eventsContract,
  githubContract,
  linksContract,
  lspContract,
  memoryContract,
  portsContract,
  serviceContract,
  settingsContract,
  systemHealthContract,
  telemetryContract,
  tokenStatsContract,
  watchContract,
  wizardContract,
  workspaceConfigContract,
};
export {
  createTaskInputSchema,
  deleteTaskOptionsSchema,
  diffCommentInputSchema,
  diffCommentMoveSchema,
  diffCommentMovesSchema,
  projectCheckoutShape,
  projectInputSchema,
  shaSchema,
} from './schemas';
export { mainSettingSchemas } from './settings';
export type { WatchKind, WatchTopic } from './watch';
/** @internal Test seam: a test declares its own channels. */
export { invoke, returns, send } from './define';
export type { ArgsIn, ArgsOut, DataOf, InvokeDef, ResponseOf, SendDef } from './define';
