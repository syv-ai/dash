import { brokenOnWindows } from '@shared/__tests__/helpers/platform';
import type { Project, StoredTask } from '@shared/types';
import type { LiveSession, LiveSessionOf } from '@main/services/claude';
import type { TaskMessageLog, TaskMessageRecord } from '@main/services/session';
import type { TaskNotice, TaskNoticeBoard } from '@main/services/tasks';

/** For `skipIf`: a test that runs dashctl, or the hook that puts it on PATH. */
export const NO_DASHCTL = brokenOnWindows(
  'dashctl is a sh script, and the control API does not start',
);

/** Minimal Task/Project rows for control tests; only the fields scope reads matter. */
export function makeTask(
  over: Partial<StoredTask> & { id: string; projectId: string },
): StoredTask {
  return {
    name: over.id,
    branch: `b-${over.id}`,
    path: `/tmp/${over.id}`,
    useWorktree: true,
    permissionMode: 'default',
    model: 'default',
    branchCreatedByDash: true,
    linkedItems: null,
    sessionHome: null,
    contextPrompt: null,
    pendingPrompt: null,
    previousPath: null,
    jobId: null,
    sessionId: null,
    sessionStoppedAt: null,
    archivedAt: null,
    dashAccess: false,
    extraArgs: null,
    addDirs: [],
    effort: null,
    agent: null,
    env: {},
    denyInsteadOfPrompting: false,
    parentTaskId: null,
    createdByTaskId: null,
    favorite: false,
    sidebarTabs: {},
    showConversation: null,
    protected: false,
    sortOrder: 0,
    totalTokens: 0,
    totalCostUsd: 0,
    tokensBackfilledAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...over,
  };
}

export function makeProject(over: Partial<Project> & { id: string }): Project {
  return {
    name: over.id,
    path: `/repos/${over.id}`,
    isGitRepo: true,
    gitRemote: null,
    gitBranch: 'main',
    baseRef: null,
    archivedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...over,
  };
}

/** Lookup deps over fixed arrays, in the shape scope/registry take. */
export function fakeLookups(projects: Project[], tasks: StoredTask[]) {
  return {
    getListedProjects: () => projects,
    getTask: (id: string) => tasks.find((t) => t.id === id),
  };
}

// ── Stand-ins for the task capabilities' service ports (appDeps wires the
// real ones; capabilities/__tests__/appDeps.test.ts pins that wiring).

/** The tasks' live sessions, kept by job id here. */
export const liveIn =
  (sessions: ReadonlyMap<string, LiveSession>): LiveSessionOf =>
  ({ jobId }) =>
    jobId ? sessions.get(jobId) : undefined;

/** A live session's address, as claudeSessionRegistry.messageAddress gives it. */
export function fakeMessageAddress(session: LiveSession | undefined): string | null {
  const socket = session?.messagingSocketPath;
  return socket ? `uds:${socket}` : null;
}

/** An in-memory message log (taskInbox's, without its per-task cap). */
export function fakeMessageLog(): TaskMessageLog {
  const byTask = new Map<string, TaskMessageRecord[]>();
  return {
    recordTaskMessage: (taskId, record) =>
      byTask.set(taskId, [...(byTask.get(taskId) ?? []), record]),
    findTaskMessage: (taskId, messageId) =>
      byTask.get(taskId)?.find((m) => m.messageId === messageId),
    taskMessages: (taskId) => byTask.get(taskId) ?? [],
  };
}

/** An in-memory notice board with taskNotices' delivery rule, without its caps:
 *  a notice goes to every listener of its sender that takes it, else it's held. */
export function fakeNoticeBoard(): TaskNoticeBoard {
  const addresses = new Map<string, string>();
  const listeners = new Map<string, Set<(n: TaskNotice) => boolean>>();
  let held: Array<{ sender: string; notice: TaskNotice }> = [];
  return {
    rememberReturnAddress: (taskId, messageId, sender) =>
      void addresses.set(`${taskId}|${messageId}`, sender),
    returnAddress: (taskId, messageId) => addresses.get(`${taskId}|${messageId}`),
    listenForNotices: (sender, listener) => {
      const set = listeners.get(sender) ?? new Set();
      listeners.set(sender, set.add(listener));
      return () => void set.delete(listener);
    },
    sendNotice: (sender, notice) => {
      let taken = false;
      for (const listener of [...(listeners.get(sender) ?? [])]) if (listener(notice)) taken = true;
      if (taken) return 'delivered';
      held.push({ sender, notice });
      return 'held';
    },
    takeHeldNotices: (sender, accept) => {
      const taken = held.filter((h) => h.sender === sender && accept(h.notice));
      held = held.filter((h) => !taken.includes(h));
      return taken.map((h) => h.notice);
    },
  };
}
