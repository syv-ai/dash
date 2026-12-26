import type { ActivityInfo, ActivityState } from '@shared/activity';
import type { Project, Task } from '@shared/types';
import { groupTasks } from '@shared/mainTask';
import type { AgentState } from '@renderer/ui/components';
import { agentState, failureReason, STATE_LABELS } from '@renderer/features/tasks';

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

/** One row of the task list. */
export interface TaskStateRow {
  task: Task;
  state: AgentState;
  /** Why a needs-you or failed task stopped; absent for the other states. */
  reason?: string;
  /** The task's project; absent if the project isn't listed. */
  projectName?: string;
  /** The main task it is under; absent at the top level. */
  mainTaskName?: string;
}

/** Idle or asleep: nothing to tell the user, so the row is dimmed. */
export function isAtRest(state: AgentState): boolean {
  return state === 'idle' || state === 'asleep';
}

/** Why a needs-you or failed task stopped. */
export function stateReason(state: AgentState, info: ActivityInfo | undefined): string | undefined {
  if (state === 'needs') return info?.detail?.trim() || STATE_LABELS.needs;
  if (state === 'fail') return failureReason(info?.error);
  return undefined;
}

/** A task's row, its project aside: its state, and why it stopped if it did. */
export function taskStateRow(
  task: Task,
  info: ActivityInfo | undefined,
  unseen: boolean,
): TaskStateRow {
  const state = agentState(info, unseen);
  const reason = stateReason(state, info);
  return reason ? { task, state, reason } : { task, state };
}

/**
 * Every non-archived task across projects, in the Projects view's order: the
 * projects as listed, each one's tasks as it orders them (a main task, then the
 * tasks under it), then the tasks of a project that isn't listed. A task's place never follows what its agent is
 * doing: a row found once is found there again, and its dot says the rest.
 */
export function listTaskRows(
  tasksByProject: Record<string, Task[]>,
  activity: Record<string, ActivityInfo>,
  unseen: ReadonlySet<string>,
  projects: Project[],
): TaskStateRow[] {
  const listed = new Set(projects.map((p) => p.id));
  const unlisted = Object.keys(tasksByProject).filter((id) => !listed.has(id));
  const projectNames = new Map(projects.map((p) => [p.id, p.name]));
  const rowOf = (task: Task, main?: Task): TaskStateRow => {
    const projectName = projectNames.get(task.projectId);
    return {
      ...taskStateRow(task, activity[task.id], unseen.has(task.id)),
      ...(projectName && { projectName }),
      ...(main && { mainTaskName: main.name }),
    };
  };
  return [...projects.map((p) => p.id), ...unlisted]
    .flatMap((id) => groupTasks(tasksByProject[id] ?? []))
    .flatMap(({ task, under }) => [rowOf(task), ...under.map((t) => rowOf(t, task))]);
}

/** Every task with a live session, in list order (the collapsed rail's rows). */
export function liveRows(rows: TaskStateRow[]): TaskStateRow[] {
  return rows.filter((r) => r.state !== 'asleep');
}

/** The Tasks view's groups, each row in one, each in list order (the sleeping
 *  ones until `byLastActive` orders them). */
export interface TaskGroups {
  /** Favourite tasks, asleep or not. */
  favorites: TaskStateRow[];
  /** Tasks with a live session, and those made this run that haven't started yet. */
  live: TaskStateRow[];
  /** Sleeping sessions and older tasks that never ran. */
  sleeping: TaskStateRow[];
}

/** A task that never ran: asleep with no session ever dispatched. */
const neverRan = (row: TaskStateRow) => row.state === 'asleep' && row.task.jobId === null;

/** When this renderer started: a task made since then is "just made". */
export const LAUNCHED_AT = new Date().toISOString();

/**
 * Splits the list into the Tasks view's groups: favourites first, then the
 * tasks with a session, the sleeping ones last (the "Sleeping tasks" fold).
 * Only sleeping and waking move a row, never what a live agent is doing. A
 * task that never ran stays up with the live ones only if it was made since
 * `launchedAt`, so a task just made never hides; an old one never started
 * from Dash has no session to show and folds away with the sleeping ones.
 */
export function taskGroups(rows: TaskStateRow[], launchedAt: string): TaskGroups {
  const rest = rows.filter((r) => !r.task.favorite);
  const up = (r: TaskStateRow) =>
    r.state !== 'asleep' || (neverRan(r) && r.task.createdAt >= launchedAt);
  return {
    favorites: rows.filter((r) => r.task.favorite),
    live: rest.filter(up),
    sleeping: rest.filter((r) => !up(r)),
  };
}

/**
 * `rows` by their session's latest activity (epoch ms, by task id), the most
 * recent first: the "Sleeping tasks" order. A task with none known (it never
 * ran, or the read hasn't landed) goes after those with one; ties keep list
 * order, so the order never flickers.
 */
export function byLastActive(
  rows: readonly TaskStateRow[],
  lastActive: Readonly<Record<string, number | null>>,
): TaskStateRow[] {
  const at = (row: TaskStateRow) => lastActive[row.task.id] ?? -Infinity;
  return [...rows].sort((a, b) => (at(a) === at(b) ? 0 : at(a) < at(b) ? 1 : -1));
}

/** Most recently updated first; id breaks ties so the order never flickers. */
function byRecency(a: Task, b: Task): number {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt < b.updatedAt ? 1 : -1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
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
