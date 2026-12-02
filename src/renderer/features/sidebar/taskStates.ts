import type { ActivityInfo, ActivityState } from '@shared/activity';
import type { Project, Task } from '@shared/types';
import type { AgentState } from '@renderer/ui/components';
import { agentState, failureReason, STATE_LABELS, STATE_ORDER } from '@renderer/features/tasks';

/** One shared entry per state, for the tasks whose list row shows no more than it. */
const BARE: Record<ActivityState, ActivityInfo> = {
  busy: { state: 'busy' },
  idle: { state: 'idle' },
  waiting: { state: 'waiting' },
  error: { state: 'error' },
  stopped: { state: 'stopped' },
};

/**
 * What a task list shows of each task's activity: its state, and a waiting or
 * failed task's whole entry. Every other task maps to one shared `{ state }`,
 * so under `useShallow` a list re-renders on a state change, not each tool call.
 */
export function listedActivity(
  activity: Record<string, ActivityInfo>,
): Record<string, ActivityInfo> {
  const out: Record<string, ActivityInfo> = {};
  for (const [id, info] of Object.entries(activity)) {
    out[id] = info.state === 'waiting' || info.state === 'error' ? info : BARE[info.state];
  }
  return out;
}

/** One row of the state-ordered task list. */
export interface TaskStateRow {
  task: Task;
  state: AgentState;
  /** Why a needs-you or failed task stopped; absent for the other states. */
  reason?: string;
  /** The task's project; absent if the project isn't listed. */
  projectName?: string;
}

export interface TaskStateList {
  /** Needs you, failed, working, done — in that order. */
  active: TaskStateRow[];
  /** Idle and sleeping tasks (at rest), most recently updated first. */
  idle: TaskStateRow[];
}

/** Done (seen) or asleep: nothing to tell the user, so the row is dimmed. */
export function isAtRest(state: AgentState): boolean {
  return state === 'idle' || state === 'asleep';
}

const ACTIVE_ORDER = STATE_ORDER.filter((s) => !isAtRest(s));

function reasonFor(state: AgentState, info: ActivityInfo | undefined): string | undefined {
  if (state === 'needs') return info?.detail?.trim() || STATE_LABELS.needs;
  if (state === 'fail') return failureReason(info?.error);
  return undefined;
}

/** Most recently updated first; id breaks ties so the order never flickers. */
function byRecency(a: Task, b: Task): number {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt < b.updatedAt ? 1 : -1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Every non-archived task across projects, in `STATE_ORDER`, most recently
 *  updated first within a state. */
export function orderTasksByState(
  tasks: Task[],
  activity: Record<string, ActivityInfo>,
  unseen: ReadonlySet<string>,
  projects: Project[],
): TaskStateList {
  const live = tasks.filter((t) => !t.archivedAt).sort(byRecency);
  const projectNames = new Map(projects.map((p) => [p.id, p.name]));

  const rows = live.map((task): TaskStateRow => {
    const info = activity[task.id];
    const state = agentState(info, unseen.has(task.id));
    const row: TaskStateRow = { task, state };
    const reason = reasonFor(state, info);
    if (reason) row.reason = reason;
    const projectName = projectNames.get(task.projectId);
    if (projectName) row.projectName = projectName;
    return row;
  });

  return {
    active: ACTIVE_ORDER.flatMap((s) => rows.filter((r) => r.state === s)),
    idle: rows.filter((r) => isAtRest(r.state)),
  };
}

/** Every task with a live session, in list order (the collapsed rail's rows). */
export function liveRows(list: TaskStateList): TaskStateRow[] {
  return [...list.active, ...list.idle.filter((r) => r.state !== 'asleep')];
}

/** The Tasks view's groups, each row in one. */
export interface TaskGroups {
  /** Favourite tasks in any state, live first: state order, then recency. */
  favorites: TaskStateRow[];
  /** Live and asking for a look: needs you, failed, working, done. */
  news: TaskStateRow[];
  /** Live at rest, then tasks made this run that haven't started yet. */
  resting: TaskStateRow[];
  /** Sleeping sessions and older tasks that never ran, most recently updated first. */
  sleeping: TaskStateRow[];
}

/** A task that never ran: asleep with no session ever dispatched. */
const neverRan = (row: TaskStateRow) => row.state === 'asleep' && row.task.jobId === null;

/** When this renderer started: a task made since then is "just made". */
export const LAUNCHED_AT = new Date().toISOString();

/**
 * Splits the state-ordered list into the Tasks view's groups: favourites
 * first, whatever their state; the live rest by what it asks of the user;
 * the sleeping ones last (the "Sleeping tasks" group). A task that never
 * ran stays up with the live ones only if it was made since `launchedAt`, so
 * a task just made never hides; an old one never started from Dash has no
 * session to show and folds away with the sleeping ones.
 */
export function taskGroups(list: TaskStateList, launchedAt: string): TaskGroups {
  const isFavorite = (r: TaskStateRow) => r.task.favorite;
  const rest = list.idle.filter((r) => !isFavorite(r));
  const live = (r: TaskStateRow) => r.state !== 'asleep';
  const justMade = (r: TaskStateRow) => neverRan(r) && r.task.createdAt >= launchedAt;
  return {
    favorites: [
      ...list.active.filter(isFavorite),
      ...list.idle.filter((r) => isFavorite(r) && live(r)),
      ...list.idle.filter((r) => isFavorite(r) && !live(r)),
    ],
    news: list.active.filter((r) => !isFavorite(r)),
    resting: [...rest.filter(live), ...rest.filter(justMade)],
    sleeping: rest.filter((r) => !live(r) && !justMade(r)),
  };
}

/**
 * The project a new task goes to when none is named: the active project,
 * else the one whose task was updated last, else the first. Null with no projects.
 */
export function newTaskProjectId(
  activeProjectId: string | null,
  projects: Project[],
  tasks: Task[],
): string | null {
  if (activeProjectId && projects.some((p) => p.id === activeProjectId)) return activeProjectId;
  const listed = new Set(projects.map((p) => p.id));
  const latest = tasks.filter((t) => !t.archivedAt && listed.has(t.projectId)).sort(byRecency)[0];
  return latest?.projectId ?? projects[0]?.id ?? null;
}
