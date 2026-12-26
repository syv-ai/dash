import { create } from 'zustand';
import type { ActivityInfo } from '@shared/activity';
import type { ClaudeBilling } from '@shared/claudeBilling';
import type { AccountLimits, AccountReading, UsageLimitHit } from '@shared/rateLimits';
import type { ContextUsage, StatusLineData } from '@shared/statusLine';
import type { RemoteControlState } from '@shared/pty';
import type { LimitHistories, LimitPaces } from './pace';

/*
 * Every IPC push is a fresh copy of the whole map, so each set in the module
 * goes through `replaceEqualDeep`: an entry that didn't change keeps its
 * identity, and a component selecting one task's entry renders only when that
 * task's changed. Select the narrowest slice (`s.taskActivity[id]`), not the map.
 */

/** One account's limits as Dash shows them, and how fast they are used. */
export interface LimitUsage {
  /** Its reading, with the window it hit full while it is at that limit
   *  (`withLimitHit`); none before it has reported or hit one. Alerts and pace
   *  go by the reading itself. */
  shown: AccountLimits | undefined;
  /** Recent readings, in memory, for the pace. */
  histories: LimitHistories;
  paces: LimitPaces;
}

export interface RuntimeState {
  taskActivity: Record<string, ActivityInfo>;
  /** Each live session's last status line (context, cost, limits, model), by task id. */
  statusLine: Record<string, StatusLineData>;
  /** How each task's session is billed, where its sign-in says, by task id. */
  billing: Record<string, ClaudeBilling>;
  /** Each live session's context, from its status line, by task id. */
  contextUsage: Record<string, ContextUsage>;
  /** Each account's limits, by its id, as main reads them from the sessions' status lines. */
  limitReadings: Record<string, AccountReading>;
  /** The usage limit each account is at, by its id, held in main (UsageLimitService). */
  limitHits: Record<string, UsageLimitHit>;
  /** What Dash makes of the two, by account id. */
  limitUsage: Record<string, LimitUsage>;
  remoteControlStates: Record<string, RemoteControlState>;
}

/** The tasks with a live session: any activity but `stopped` (a sleeping
 *  session has no orb). For a `useShallow` selector: the ids, not the map. */
export function liveSessionIds(activity: Record<string, ActivityInfo>): string[] {
  return Object.keys(activity).filter((id) => activity[id]!.state !== 'stopped');
}

/** The live sessions' state; `runtimeModule` (module.ts) fills it from main's pushes. */
export const useRuntime = create<RuntimeState>(() => ({
  taskActivity: {},
  statusLine: {},
  billing: {},
  contextUsage: {},
  limitReadings: {},
  limitHits: {},
  limitUsage: {},
  remoteControlStates: {},
}));
