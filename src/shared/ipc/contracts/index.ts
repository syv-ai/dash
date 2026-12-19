import { agentContract } from './agent';
import type { InvokeDef, SendDef } from './define';
import { eventsContract } from './events';
import { settingsContract } from './settings';
import { systemHealthContract } from './systemHealth';
import { tokenStatsContract } from './tokenStats';
import { watchContract } from './watch';

// Values for main, which parses with the schemas; the renderer, the preload and
// src/types import types only, so no zod reaches the renderer's bundle.

/** Every channel the renderer invokes or sends, one domain's object each. */
export const contract = {
  ...agentContract,
  ...eventsContract,
  ...settingsContract,
  ...systemHealthContract,
  ...tokenStatsContract,
  ...watchContract,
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
  eventsContract,
  settingsContract,
  systemHealthContract,
  tokenStatsContract,
  watchContract,
};
export { mainSettingSchemas } from './settings';
export type { WatchKind, WatchTopic } from './watch';
/** @internal Test seam: a test declares its own channels. */
export { invoke, returns, send } from './define';
export type { ArgsIn, ArgsOut, DataOf, InvokeDef, ResponseOf, SendDef } from './define';
