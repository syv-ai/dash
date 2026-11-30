import { create } from 'zustand';
import type {
  ActivityInfo,
  AutoUpdateStatus,
  ClaudeUpdateMode,
  ClaudeUpdateState,
  ContextUsage,
  RateLimits,
  RemoteControlState,
  StatusLineData,
  SupervisorSession,
  Task,
  UsageLimitHit,
} from '@shared/types';
import {
  bus,
  ipc,
  onSelect,
  playNotificationSound,
  playPeonSound,
  snapshot,
  toast,
} from '@renderer/platform';
import { limitPaces, recordLimits, type LimitHistories, type LimitPaces } from './pace';
import { mergeRateLimits, withLimitHit } from '@shared/rateLimits';
import { replaceEqualDeep } from '@renderer/lib';
import type { InitScope, StoreModule } from '@renderer/platform';
import { emptyTracker, observeActivity } from './activityTransitions';
import { readClaudeCli } from './claudeCli';
import { useProjects } from '@renderer/state/projects';
import { useSettings } from '@renderer/state/settings';

interface TokenStatsRollup {
  totalTokens: number;
  totalCostUsd: number;
  taskCount: number;
}

/*
 * Every IPC push is a fresh copy of the whole map, so each set below goes
 * through `replaceEqualDeep`: an entry that didn't change keeps its identity,
 * and a component selecting one task's entry renders only when that task's
 * changed. Select the narrowest slice (`s.taskActivity[id]`), not the map.
 */
export interface RuntimeState {
  taskActivity: Record<string, ActivityInfo>;
  /** Each live session's last status line (context, cost, limits, model), by task id. */
  statusLine: Record<string, StatusLineData>;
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
  projectTokenStats: Record<string, TokenStatsRollup>;
  /** Memories written since each project's memory last showed (the Agent tab), by project id. */
  newMemoryCounts: Record<string, number>;
  globalTokenStats: TokenStatsRollup;
  /** Every session under Claude Code's supervisor (`claude agents --json --all`),
   *  refreshed by main's reconcile loop. Task-owned rows are matched by
   *  `Task.jobId`; the rest are "foreign" and listed per project. */
  supervisorSessions: SupervisorSession[];
  /** The updater's whole state, or null before main has answered. Drives the
   *  sidebar banner and the Settings → Updates card. */
  updateStatus: AutoUpdateStatus | null;
  /** Live sessions on an older Claude Code than the installed one, and any
   *  restart onto it in progress; null before main has answered. */
  claudeUpdate: ClaudeUpdateState | null;
}

export interface RuntimeActions {
  refreshTokenRollups: () => Promise<void>;
  refreshNewMemoryCounts: () => Promise<void>;
  /** The project's memory showed: clear its badge, here and in the DB. */
  markMemorySeen: (projectId: string) => Promise<void>;
  refreshSessions: () => Promise<void>;
  stopSession: (jobId: string) => Promise<void>;
  removeSession: (jobId: string) => Promise<void>;
  /** Turn a foreign session into a task under `projectId`; resolves with the task. */
  adoptSession: (projectId: string, jobId: string) => Promise<Task | null>;
  /** Ask main to look for an update now (bypasses the background cooldown). */
  checkForUpdates: () => Promise<void>;
  installUpdate: () => Promise<void>;
  /** Restart the outdated sessions on the installed Claude Code, now or once every task is done. */
  restartClaudeSessions: (mode: ClaudeUpdateMode) => Promise<void>;
  cancelClaudeRestart: () => Promise<void>;
  /** Wire every live IPC subscription, registering each one's teardown as it is made. */
  init: (scope: InitScope) => void;
}

export type RuntimeStore = RuntimeState & RuntimeActions;

/** The tasks with a live session: any activity but `stopped` (a sleeping
 *  session has no orb). For a `useShallow` selector: the ids, not the map. */
export function liveSessionIds(activity: Record<string, ActivityInfo>): string[] {
  return Object.keys(activity).filter((id) => activity[id]!.state !== 'stopped');
}

/** A failed first read leaves the store as it was; the event's next push fills it. */
const snapshotFailed = (channel: string) => (err: unknown) =>
  console.warn(`[${channel}] snapshot failed:`, err);

export const useRuntime = create<RuntimeStore>((set, get) => ({
  taskActivity: {},
  statusLine: {},
  contextUsage: {},
  rateLimits: undefined,
  usageLimit: null,
  shownLimits: undefined,
  limitHistories: {},
  paces: {},
  remoteControlStates: {},
  projectTokenStats: {},
  newMemoryCounts: {},
  globalTokenStats: { totalTokens: 0, totalCostUsd: 0, taskCount: 0 },
  supervisorSessions: [],
  updateStatus: null,
  claudeUpdate: null,

  refreshSessions: async () => {
    const resp = await ipc().sessionList({ refresh: true });
    const rows = resp.success ? resp.data : undefined;
    if (rows) set((s) => ({ supervisorSessions: replaceEqualDeep(s.supervisorSessions, rows) }));
  },

  stopSession: async (jobId) => {
    const resp = await ipc().sessionStop(jobId);
    if (!resp.success) toast.error(resp.error ?? 'Could not stop the session');
  },

  removeSession: async (jobId) => {
    const resp = await ipc().sessionRemove(jobId);
    if (!resp.success) toast.error(resp.error ?? 'Could not remove the session');
  },

  adoptSession: async (projectId, jobId) => {
    const resp = await ipc().sessionAdopt({ projectId, jobId });
    if (!resp.success || !resp.data) {
      toast.error(resp.error ?? 'Could not adopt the session');
      return null;
    }
    await useProjects.getState().loadTasks(projectId);
    return resp.data;
  },

  checkForUpdates: async () => {
    const resp = await ipc().autoUpdateCheck();
    if (!resp.success) {
      toast.error(resp.error ?? 'Could not check for updates');
      return;
    }
    // The check may have been a no-op (already downloading, or in the cooldown)
    // that emits nothing; without this the card can sit on "Checking…" forever.
    await snapshot('autoUpdate:status').then(
      (updateStatus) => set({ updateStatus }),
      snapshotFailed('autoUpdate:status'),
    );
  },

  installUpdate: async () => {
    const resp = await ipc().autoUpdateQuitAndInstall();
    if (!resp.success) toast.error(resp.error ?? 'Could not install the update');
  },

  restartClaudeSessions: async (mode) => {
    const resp = await ipc().claudeUpdateRestart(mode);
    if (!resp.success) toast.error(resp.error ?? 'Could not restart the sessions');
  },

  cancelClaudeRestart: async () => {
    const resp = await ipc().claudeUpdateCancel();
    if (!resp.success) toast.error(resp.error ?? 'Could not cancel the restart');
  },

  refreshTokenRollups: async () => {
    const { projects } = useProjects.getState();
    const global = await ipc().getGlobalTokenStats();
    if (global.success && global.data) set({ globalTokenStats: global.data });
    const entries = await Promise.all(
      projects.map(async (p) => {
        const r = await ipc().getProjectTokenStats(p.id);
        return [
          p.id,
          r.success && r.data ? r.data : { totalTokens: 0, totalCostUsd: 0, taskCount: 0 },
        ] as const;
      }),
    );
    set({ projectTokenStats: Object.fromEntries(entries) });
  },

  refreshNewMemoryCounts: async () => {
    const resp = await ipc().memoryNewCounts();
    if (resp.success && resp.data) set({ newMemoryCounts: resp.data });
  },

  markMemorySeen: async (projectId) => {
    set((s) => ({ newMemoryCounts: { ...s.newMemoryCounts, [projectId]: 0 } }));
    const resp = await ipc().memoryMarkSeen({ projectId });
    if (!resp.success) console.warn('[memoryMarkSeen] failed:', resp.error);
  },

  init: ({ add }) => {
    // ── Activity (PTY busy/idle) ───────────────────────────
    {
      let tracker = emptyTracker();
      const observe = (activity: Record<string, ActivityInfo>) => {
        const r = observeActivity(tracker, activity, Date.now());
        tracker = r.tracker;
        return r;
      };

      const unsub = bus.on('pty:activity', (newActivity) => {
        const sound = useSettings.getState().notificationSound;
        const { finished, started } = observe(newActivity);
        // Peon mode: an idle → busy transition (the user submitted a prompt).
        if (sound === 'peon' && started.length > 0) playPeonSound('yes');
        if (finished.length > 0) {
          playNotificationSound(sound);
          const currentActiveId = useProjects.getState().activeTaskId;
          const toMarkUnseen = finished.filter((id) => id !== currentActiveId);
          if (toMarkUnseen.length > 0) {
            useSettings.getState().setUnseenTaskIds((prev) => new Set([...prev, ...toMarkUnseen]));
          }
        }
        set((s) => ({ taskActivity: replaceEqualDeep(s.taskActivity, newActivity) }));
      });
      add(unsub);

      // Observed but not handled as a push: no sound for a transition nobody saw.
      void snapshot('pty:activity').then((activity) => {
        observe(activity);
        set((s) => ({ taskActivity: replaceEqualDeep(s.taskActivity, activity) }));
      }, snapshotFailed('pty:activity'));
    }

    // ── Status line (context, cost, limits, model) ─────────
    // Stale entries go with ContextUsageService.unregister() on PTY exit.
    {
      const receive = (data: Record<string, StatusLineData>) => {
        const now = Date.now();
        set((s) => {
          const statusLine = replaceEqualDeep(s.statusLine, data);
          const contextUsage = replaceEqualDeep(
            s.contextUsage,
            Object.fromEntries(Object.entries(statusLine).map(([id, sl]) => [id, sl.contextUsage])),
          );
          const rateLimits = replaceEqualDeep(s.rateLimits, mergeRateLimits(statusLine, now));
          const limitHistories = rateLimits
            ? recordLimits(s.limitHistories, rateLimits, now)
            : s.limitHistories;
          const paces = replaceEqualDeep(s.paces, limitPaces(limitHistories, rateLimits ?? {}));
          const shownLimits = replaceEqualDeep(
            s.shownLimits,
            withLimitHit(rateLimits, s.usageLimit, now),
          );
          return { statusLine, contextUsage, rateLimits, shownLimits, limitHistories, paces };
        });
      };
      add(bus.on('pty:statusLine', receive));
      void snapshot('pty:statusLine').then(receive, snapshotFailed('pty:statusLine'));
    }

    // ── Usage limit (account-wide, held in main) ───────────
    {
      const receive = (usageLimit: UsageLimitHit | null) =>
        set((s) => ({
          usageLimit,
          shownLimits: replaceEqualDeep(
            s.shownLimits,
            withLimitHit(s.rateLimits, usageLimit, Date.now()),
          ),
        }));
      add(bus.on('pty:usageLimit', receive));
      void snapshot('pty:usageLimit').then(receive, snapshotFailed('pty:usageLimit'));
    }

    // ── Supervisor sessions ────────────────────────────────
    {
      const receive = (rows: SupervisorSession[]) =>
        set((s) => ({ supervisorSessions: replaceEqualDeep(s.supervisorSessions, rows) }));
      add(bus.on('session:list', receive));
      void ipc()
        .sessionList()
        .then((resp) => {
          if (resp.success && resp.data) receive(resp.data);
        });
    }

    // ── Remote control ─────────────────────────────────────
    {
      const unsub = bus.on('rc:stateChanged', ({ ptyId, state }) => {
        set((s) => {
          if (!state) {
            const next = { ...s.remoteControlStates };
            delete next[ptyId];
            return { remoteControlStates: next };
          }
          return { remoteControlStates: { ...s.remoteControlStates, [ptyId]: state } };
        });
      });
      add(unsub);

      void ipc()
        .ptyRemoteControlGetAllStates()
        .then((resp) => {
          if (resp.success && resp.data) set({ remoteControlStates: resp.data });
        });
    }

    // ── Token rollups: now, and again whenever the project list changes ─
    add(
      onSelect(
        useProjects,
        (s) => s.projects,
        () => void get().refreshTokenRollups(),
        {
          immediate: true,
        },
      ),
    );

    // ── Token stats: write per-task rollups back into projectsStore ─
    {
      const unsub = bus.on('tokenStats:updated', (update) => {
        useProjects.getState().applyTokenStats(update);
        void get().refreshTokenRollups();
      });
      add(unsub);
    }

    // ── New-memory badges (main watches every project's memory folder) ─
    {
      const unsub = bus.on('memory:newCount', ({ projectId, count }) =>
        set((s) => ({ newMemoryCounts: { ...s.newMemoryCounts, [projectId]: count } })),
      );
      add(unsub);
      void get()
        .refreshNewMemoryCounts()
        .catch((err) => console.warn('[memoryNewCounts] failed:', err));
    }

    // ── Auto-update ────────────────────────────────────────
    {
      const receive = (updateStatus: AutoUpdateStatus) => set({ updateStatus });
      add(bus.on('autoUpdate:status', receive));
      void snapshot('autoUpdate:status').then(receive, snapshotFailed('autoUpdate:status'));
    }

    // ── Claude Code update (live sessions on an older CLI) ─
    {
      const receive = (claudeUpdate: ClaudeUpdateState) => set({ claudeUpdate });
      add(bus.on('claudeUpdate:state', receive));
      void snapshot('claudeUpdate:state').then(receive, snapshotFailed('claudeUpdate:state'));
    }

    // ── Claude CLI floor ───────────────────────────────────
    void readClaudeCli();
  },
}));

/** Activity, status lines, limits, sessions, remote control, token writeback, updates. */
export const runtimeModule: StoreModule = {
  name: 'runtime',
  after: ['settings'],
  init: (scope) => useRuntime.getState().init(scope),
};
