import { create } from 'zustand';
import type { ActivityInfo } from '@shared/activity';
import type { ClaudeBilling } from '@shared/claudeBilling';
import type { RateLimits, UsageLimitHit } from '@shared/rateLimits';
import type { ContextUsage, StatusLineData } from '@shared/statusLine';
import type { RemoteControlState } from '@shared/pty';
import type { LimitHistories, LimitPaces } from './pace';

/*
 * Every IPC push is a fresh copy of the whole map, so each set in the module
 * goes through `replaceEqualDeep`: an entry that didn't change keeps its
 * identity, and a component selecting one task's entry renders only when that
 * task's changed. Select the narrowest slice (`s.taskActivity[id]`), not the map.
 */
export interface RuntimeState {
  taskActivity: Record<string, ActivityInfo>;
  /** Each live session's last status line (context, cost, limits, model), by task id. */
  statusLine: Record<string, StatusLineData>;
  /** How each task's session is billed, where its sign-in says, by task id. */
  billing: Record<string, ClaudeBilling>;
  /** Each live session's context, from its status line, by task id. */
  contextUsage: Record<string, ContextUsage>;
  /** The account's limits, merged across the sessions' status lines (`mergeRateLimits`). */
  rateLimits: RateLimits | undefined;
  /** The usage limit the account is at, held in main (UsageLimitService); null when none. */
  usageLimit: UsageLimitHit | null;
  /** The limits as the usage rings show them: `rateLimits` with the hit window
   *  full while the account is at it (`withLimitHit`). Alerts and pace read
   *  `rateLimits`, the readings themselves. */
  shownLimits: RateLimits | undefined;
  /** Recent readings of the limits, in memory, for their pace. */
  limitHistories: LimitHistories;
  paces: LimitPaces;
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
  rateLimits: undefined,
  usageLimit: null,
  shownLimits: undefined,
  limitHistories: {},
  paces: {},
  remoteControlStates: {},
}));
