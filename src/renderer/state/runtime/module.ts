import { caught } from '@shared/caught';
import type { ActivityInfo } from '@shared/activity';
import type { ClaudeBilling } from '@shared/claudeBilling';
import type { AccountLimits, UsageLimitHit } from '@shared/rateLimits';
import type { StatusLineData } from '@shared/statusLine';
import { bus, ipc, snapshot, type InitScope, type StoreModule } from '@renderer/platform';
import { withLimitHit } from '@shared/rateLimits';
import { replaceEqualDeep } from '@renderer/lib';
import { useProjects } from '@renderer/state/projects';
import { useSettings } from '@renderer/state/settings';
import { emptyTracker, observeActivity } from './activityTransitions';
import { readClaudeCli } from './claudeCli';
import { limitPaces, recordLimits } from './pace';
import { useRuntime, type RuntimeState } from './runtimeStore';

/** The tasks an activity push moved: `finished` a turn, `started` one (`observeActivity`). */
export interface ActivityTransitions {
  finished: string[];
  started: string[];
}

const transitionListeners = new Set<(transitions: ActivityTransitions) => void>();

/** Heard on each activity push that moved a task; never for the first read,
 *  so nothing reacts to a transition nobody saw. */
export function onActivityTransitions(
  listener: (transitions: ActivityTransitions) => void,
): () => void {
  transitionListeners.add(listener);
  return () => transitionListeners.delete(listener);
}

/** A failed first read leaves the store as it was; the event's next push fills it. */
const snapshotFailed = (channel: string) => (err: unknown) =>
  caught('runtime.snapshot', err, `${channel}: the first read failed`);

const set = useRuntime.setState;

function followActivity({ add }: InitScope): void {
  let tracker = emptyTracker();
  const observe = (activity: Record<string, ActivityInfo>) => {
    const r = observeActivity(tracker, activity, Date.now());
    tracker = r.tracker;
    return r;
  };

  add(
    bus.on('pty:activity', (newActivity) => {
      const { finished, started } = observe(newActivity);
      if (finished.length > 0 || started.length > 0) {
        for (const listener of transitionListeners) listener({ finished, started });
      }
      if (finished.length > 0) {
        const currentActiveId = useProjects.getState().activeTaskId;
        const toMarkUnseen = finished.filter((id) => id !== currentActiveId);
        if (toMarkUnseen.length > 0) {
          useSettings.getState().setUnseenTaskIds((prev) => new Set([...prev, ...toMarkUnseen]));
        }
      }
      set((s) => ({ taskActivity: replaceEqualDeep(s.taskActivity, newActivity) }));
    }),
  );

  // Observed but not handled as a push: a turn under way still finishes.
  void snapshot('pty:activity').then((activity) => {
    observe(activity);
    set((s) => ({ taskActivity: replaceEqualDeep(s.taskActivity, activity) }));
  }, snapshotFailed('pty:activity'));
}

/** The limits read at `now`, with all the store derives from them. */
function limitsRead(s: RuntimeState, limits: AccountLimits | undefined, now: number) {
  const rateLimits = replaceEqualDeep(s.rateLimits, limits);
  const limitHistories = rateLimits
    ? recordLimits(s.limitHistories, { limits: rateLimits, before: s.rateLimits }, now)
    : s.limitHistories;
  return {
    rateLimits,
    limitHistories,
    paces: replaceEqualDeep(s.paces, limitPaces(limitHistories, rateLimits ?? {}, now)),
    shownLimits: replaceEqualDeep(s.shownLimits, withLimitHit(rateLimits, s.usageLimit, now)),
  };
}

// Stale entries go with ContextUsageService.unregister() on PTY exit.
function followStatusLines({ add }: InitScope): void {
  const receive = (data: Record<string, StatusLineData>) =>
    set((s) => {
      const statusLine = replaceEqualDeep(s.statusLine, data);
      const contextUsage = replaceEqualDeep(
        s.contextUsage,
        Object.fromEntries(
          Object.entries(statusLine).flatMap(([id, sl]) =>
            sl.contextUsage ? [[id, sl.contextUsage]] : [],
          ),
        ),
      );
      // Main sends the limits only as they change: the pace slows by the
      // readings that stay the same.
      return { statusLine, contextUsage, ...limitsRead(s, s.rateLimits, Date.now()) };
    });
  add(bus.on('pty:statusLine', receive));
  void snapshot('pty:statusLine').then(receive, snapshotFailed('pty:statusLine'));
}

function followRateLimits({ add }: InitScope): void {
  const receive = (limits: AccountLimits | null) =>
    set((s) => limitsRead(s, limits ?? undefined, Date.now()));
  add(bus.on('usage:rateLimits', receive));
  void snapshot('usage:rateLimits').then(receive, snapshotFailed('usage:rateLimits'));
}

function followBilling({ add }: InitScope): void {
  const receive = (data: Record<string, ClaudeBilling>) =>
    set((s) => ({ billing: replaceEqualDeep(s.billing, data) }));
  add(bus.on('claude:billing', receive));
  void snapshot('claude:billing').then(receive, snapshotFailed('claude:billing'));
}

/** The account-wide usage limit, held in main. */
function followUsageLimit({ add }: InitScope): void {
  const receive = (usageLimit: UsageLimitHit | null) =>
    set((s) => ({
      usageLimit,
      shownLimits: replaceEqualDeep(
        s.shownLimits,
        withLimitHit(s.rateLimits, usageLimit, Date.now()),
      ),
    }));
  add(bus.on('usage:limit', receive));
  void snapshot('usage:limit').then(receive, snapshotFailed('usage:limit'));
}

function followRemoteControl({ add }: InitScope): void {
  // The PTYs a push updated before the first read answered: that answer is
  // older than the push, so it fills in only the others.
  let pushedBeforeSeed: Set<string> | null = new Set();
  add(
    bus.on('pty:remoteControlChanged', ({ ptyId, state }) => {
      pushedBeforeSeed?.add(ptyId);
      set((s) => {
        if (!state) {
          const next = { ...s.remoteControlStates };
          delete next[ptyId];
          return { remoteControlStates: next };
        }
        return { remoteControlStates: { ...s.remoteControlStates, [ptyId]: state } };
      });
    }),
  );
  void ipc()
    .invoke('pty:getRemoteControlStates')
    .then((resp) => {
      const pushed = pushedBeforeSeed;
      pushedBeforeSeed = null;
      if (!resp.success || !resp.data || !pushed) return;
      const seed = Object.entries(resp.data).filter(([ptyId]) => !pushed.has(ptyId));
      set((s) => ({
        remoteControlStates: { ...Object.fromEntries(seed), ...s.remoteControlStates },
      }));
    });
}

/** The live sessions: activity, status lines, billing, limits, remote control, and the Claude CLI floor. */
export const runtimeModule: StoreModule = {
  name: 'runtime',
  after: ['settings', 'projects'],
  init(scope) {
    followActivity(scope);
    followStatusLines(scope);
    followRateLimits(scope);
    followBilling(scope);
    followUsageLimit(scope);
    followRemoteControl(scope);
    void readClaudeCli();
  },
};
