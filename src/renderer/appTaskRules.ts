import type { Project, Task } from '../shared/types';
import { canShareFolder } from '../shared/folderSharing';

/*
 * The decisions App's effects take about tasks, lifted out of the effect
 * bodies unchanged so they can be pinned in Node (refactor plan D11) before
 * P7 moves each into its store or boot module.
 */

type TasksByProject = Record<string, Task[]>;

/** The unseen set once `taskId` is opened: the same set when it wasn't unseen. */
export function withoutUnseen(prev: Set<string>, taskId: string): Set<string> {
  if (!prev.has(taskId)) return prev;
  const next = new Set(prev);
  next.delete(taskId);
  return next;
}

/** A single step of the global token total at or above this is a load or a
 *  backfill, not live use, and celebrates nothing. */
export const BILLION_JUMP_LIMIT = 50_000_000;

/**
 * The billion-token milestones the total crossed going from `prev` to `next`.
 * None on the first reading (`prev` null), on a drop, or on a jump of
 * BILLION_JUMP_LIMIT or more.
 */
export function billionMilestones(prev: number | null, next: number): number[] {
  if (prev === null) return [];
  const delta = next - prev;
  if (delta <= 0 || delta >= BILLION_JUMP_LIMIT) return [];
  const prevB = Math.floor(prev / 1_000_000_000);
  const newB = Math.floor(next / 1_000_000_000);
  const crossed: number[] = [];
  for (let b = prevB + 1; b <= newB; b++) crossed.push(b);
  return crossed;
}

/** The rotation order without tasks that no longer exist, or null when it
 *  needs no change (or nothing has loaded yet). */
export function prunedRotationOrder(
  tasksByProject: TasksByProject,
  rotationOrder: readonly string[],
): string[] | null {
  const allTaskIds = new Set(
    Object.values(tasksByProject)
      .flat()
      .map((t) => t.id),
  );
  if (allTaskIds.size > 0 && rotationOrder.length > 0) {
    const pruned = rotationOrder.filter((id) => allTaskIds.has(id));
    if (pruned.length !== rotationOrder.length) return pruned;
  }
  return null;
}

/** The tasks Ctrl+Tab walks: live, not archived, not excluded, in the
 *  persisted rotation order (unknown tasks last). */
export function rotationTasksOf(
  tasksByProject: TasksByProject,
  liveTaskIds: readonly string[],
  rotationExclusions: ReadonlySet<string>,
  rotationOrder: readonly string[],
): Task[] {
  const live = new Set(liveTaskIds);
  const tasks: Task[] = [];
  for (const projectTasks of Object.values(tasksByProject)) {
    for (const task of projectTasks) {
      if (!task.archivedAt && live.has(task.id) && !rotationExclusions.has(task.id)) {
        tasks.push(task);
      }
    }
  }
  if (rotationOrder.length > 0) {
    const orderMap = new Map(rotationOrder.map((id, i) => [id, i]));
    tasks.sort((a, b) => (orderMap.get(a.id) ?? Infinity) - (orderMap.get(b.id) ?? Infinity));
  }
  return tasks;
}

/** Every listed project has had its tasks loaded (counted, not matched). */
export function allTasksLoaded(projectCount: number, tasksByProject: TasksByProject): boolean {
  return Object.keys(tasksByProject).length >= projectCount;
}

/**
 * The active task is gone (deleted or archived) and should be deselected:
 * asked only once every project's tasks have loaded, so tasks loading out of
 * order across projects don't clear it early.
 */
export function shouldDeselectActiveTask(
  activeTaskId: string | null,
  projectCount: number,
  tasksByProject: TasksByProject,
  find: (id: string) => Task | undefined,
): boolean {
  if (!activeTaskId || projectCount === 0) return false;
  if (!allTasksLoaded(projectCount, tasksByProject)) return false;
  const current = find(activeTaskId);
  return !(current && !current.archivedAt);
}

export interface SharedFolderOffender {
  projectName: string;
  path: string;
  tasks: string[];
}

/** Non-worktree, live tasks in one folder that may not share it (a task on a
 *  branch needs its folder to itself, see folderSharing). */
export function sharedFolderOffenders(
  tasksByProject: TasksByProject,
  projects: readonly Project[],
): SharedFolderOffender[] {
  const offenders: SharedFolderOffender[] = [];
  for (const [projectId, tasks] of Object.entries(tasksByProject)) {
    const groups = new Map<string, Task[]>();
    for (const t of tasks) {
      if (t.useWorktree || t.archivedAt) continue;
      const list = groups.get(t.path) ?? [];
      list.push(t);
      groups.set(t.path, list);
    }
    for (const [path, group] of groups) {
      if (group.some((t, i) => group.some((u, j) => i < j && !canShareFolder(t, u)))) {
        const project = projects.find((p) => p.id === projectId);
        offenders.push({
          projectName: project?.name ?? projectId,
          path,
          tasks: group.map((t) => t.name),
        });
      }
    }
  }
  return offenders;
}

/** The shared-folder warning's list: `"project": "a", "b"; …`. */
export function sharedFolderSummary(offenders: readonly SharedFolderOffender[]): string {
  return offenders
    .map((o) => `"${o.projectName}": ${o.tasks.map((n) => `"${n}"`).join(', ')}`)
    .join('; ');
}

/** Task names by id, across projects. */
export function taskNamesOf(tasksByProject: TasksByProject): Record<string, string> {
  const names: Record<string, string> = {};
  for (const tasks of Object.values(tasksByProject)) {
    for (const t of tasks) names[t.id] = t.name;
  }
  return names;
}

/** The task one step from the active one, wrapping; undefined with none.
 *  With no active task in the list, forward lands on the first. */
export function cycledTaskId(
  tasks: readonly Task[],
  activeTaskId: string | null,
  direction: 1 | -1,
): string | undefined {
  if (tasks.length === 0) return undefined;
  const currentIdx = tasks.findIndex((t) => t.id === activeTaskId);
  const nextIdx = (currentIdx + direction + tasks.length) % tasks.length;
  return tasks[nextIdx]!.id;
}

/** The preferred IDE once the installed ones are known: one that was
 *  uninstalled falls back to auto; auto and custom stay. */
export function preferredIdeAfterDetect(
  current: string,
  detected: ReadonlyArray<{ id: string }>,
): string {
  if (current === 'auto' || current === 'custom') return current;
  if (detected.some((d) => d.id === current)) return current;
  return 'auto';
}

export interface LegacyDrawerTabs {
  taskId: string;
  tabs: Array<{ id: string; kind: 'shell' | 'tui'; label: string; position: number }>;
  activeTabId: string | null;
}

/** The pre-SQLite drawer tabs (`shellTabs:<task>`, `shellActiveTab:<task>`)
 *  still in storage, for the one-time move to main. Corrupt entries are skipped. */
export function legacyShellTabEntries(
  storage: Pick<Storage, 'length' | 'key' | 'getItem'>,
): LegacyDrawerTabs[] {
  const entries: LegacyDrawerTabs[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key?.startsWith('shellTabs:')) continue;
    const taskId = key.slice('shellTabs:'.length);
    try {
      const raw = JSON.parse(storage.getItem(key) ?? '[]');
      if (!Array.isArray(raw)) continue;
      entries.push({
        taskId,
        tabs: raw.map((t: { id: string; label?: string }, idx: number) => ({
          id: t.id,
          kind: 'shell' as const,
          label: t.label ?? String(idx + 1),
          position: idx,
        })),
        activeTabId: storage.getItem(`shellActiveTab:${taskId}`),
      });
    } catch {
      /* skip corrupted */
    }
  }
  return entries;
}
