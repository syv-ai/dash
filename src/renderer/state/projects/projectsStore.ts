import { create } from 'zustand';
import { archiveConfirm } from './archiveConfirm';
import { withoutTask } from './taskRules';
import type {
  Project,
  Task,
  DeleteTaskOptions,
  TaskLaunchOptions,
  TaskPatch,
  CreateTaskOptions,
  CreateTaskResult,
  LinkedItem,
  LinkedItemsShortfall,
  StoredTask,
} from '@shared/types';
import type { RendererSleepReason } from '@shared/pty';
import type { TokenStatsUpdate, TaskTokenTotals } from '@shared/tokenStats';
import type { DeleteProjectOptions } from '@shared/taskOptions';
import { withTabChoice, type HideableTab, type TabChoice } from '@shared/sidebarTabs';
import { inGroupOrder, mainTaskOf, tasksUnder } from '@shared/mainTask';
import { isOrchestratorProject, isOrchestratorTask, type Orchestrator } from '@shared/orchestrator';
import {
  confirm,
  confirmWith,
  createGeneration,
  ipc,
  request,
  storage,
  toast,
  track,
  type Generation,
  type StorageKey,
  type Token,
} from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';

/** The one toast after a task is created with linked issues/work items, whose
 *  context the SessionStart hook injects: the ids linked, and the work items
 *  main couldn't read or left out. The ids are plain text: the links already
 *  sit on the task. */
function notifyContextInjected(
  linkedItems: LinkedItem[],
  { unread, refused }: LinkedItemsShortfall,
) {
  const linked = linkedItems.filter((i) => !(i.provider === 'ado' && refused.includes(i.id)));
  const maxVisible = 3;
  const ids = linked.slice(0, maxVisible).map((item) => `#${item.id}`);
  const overflow = linked.length - maxVisible;
  if (overflow > 0) ids.push(`+${overflow} more`);
  const meta = ids.join(' ');
  const one = (ids: number[]) => ids.length === 1;
  const description = [
    unread.length > 0 &&
      `Dash couldn't read the text of ${references(unread)}, so the task has only ${one(unread) ? 'its title' : 'their titles'}.`,
    refused.length > 0 &&
      `${references(refused)} ${one(refused) ? "isn't" : "aren't"} this project's, so ${one(refused) ? "it isn't" : "they aren't"} linked.`,
  ]
    .filter(Boolean)
    .join(' ');
  if (!description) toast.info('Context injected', { meta });
  else if (linked.length === 0) toast.warning('Nothing linked', { description });
  else toast.warning('Context injected', { meta, description });
}

/** `#8`, `#8 and #9`, `#8, #9 and #10`. */
function references(ids: number[]): string {
  const refs = ids.map((id) => `#${id}`);
  return refs.length < 2 ? refs.join('') : `${refs.slice(0, -1).join(', ')} and ${refs.at(-1)}`;
}

export interface ProjectsState {
  /** Projects in the project list. Archived ones live in `archivedProjects`
   *  only, so everything that walks `projects` skips them. */
  projects: Project[];
  archivedProjects: Project[];
  /** A project list has landed from main: until then a project missing from
   *  both lists may only be not loaded yet. */
  projectsLoaded: boolean;
  tasksByProject: Record<string, Task[]>;
  /** Each task's token totals by task id, kept off its Task so a recompute
   *  re-renders only the views that show them. */
  tokenTotals: Record<string, TaskTokenTotals>;
  /** Dash's orchestrator and its built-in project, while its setting is on.
   *  No list holds either; the lookups by id and path find them, so a
   *  selection of it works as any task's. */
  orchestrator: Orchestrator<Task> | null;
  activeProjectId: string | null;
  activeTaskId: string | null;
  isCreatingTask: boolean;
  /** Tasks whose archive is in flight: main waits for a session start in flight first (up to its deadline). */
  archivingTaskIds: Record<string, true>;
  /** Id of a project just created via the wizard: the sidebar's tree reveals
   *  its row and clears this once it is in view (`onDone`), whenever the
   *  sidebar next shows it. A list that lands without it clears it too, so
   *  it never waits on a row that can't come. */
  justCreatedProjectId: string | null;
}

/** An id by its raw name; none when nothing is stored. */
const idKey = (name: string): StorageKey<string | null> => ({
  name,
  decode: (raw) => raw,
  encode: (id) => id ?? '',
});
/** The selection a restart comes back to. */
export const ACTIVE_PROJECT_ID = idKey('activeProjectId');
export const ACTIVE_TASK_ID = idKey('activeTaskId');

function persistActive(key: StorageKey<string | null>, id: string | null) {
  if (id) storage.set(key, id);
  else storage.remove(key);
}

/** The sidebar's project order, by id; none when nothing is stored or it is not a list. */
const PROJECT_ORDER: StorageKey<string[]> = {
  name: 'projectOrder',
  decode: (raw) => {
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  },
  encode: (ids) => JSON.stringify(ids),
};

export interface ProjectsActions {
  /** Select the project; an active task of another project is deselected with it. */
  setActiveProject: (id: string | null) => void;
  /** Select a task of the active project, or none: its overview (deselecting
   *  the orchestrator shows the first listed project instead). */
  setActiveTask: (id: string | null) => void;
  /** A person picked this task: select it and its project, and bring it back
   *  into the rotation if it was excluded. */
  selectTask: (projectId: string, taskId: string) => void;
  /** Show the project with no task open: its overview. Null shows no project. */
  showProject: (id: string | null) => void;
  clearJustCreatedProject: () => void;
  /** Latest wins: a list that an overlapping load overtook is dropped, and every call resolves once the latest has landed. */
  loadProjects: () => Promise<void>;
  /** Latest wins per project, likewise. */
  loadTasks: (projectId: string) => Promise<void>;
  /** Latest wins, likewise; lands none while its setting is off. */
  loadOrchestrator: () => Promise<void>;
  /** A project the wizard just created: list it, select it and flag it for the sidebar's scroll. */
  openCreatedProject: (projectId: string) => Promise<void>;
  /** A task's token totals changed (main's push): update its entry, only on a change. */
  applyTokenStats: (update: TokenStatsUpdate) => void;
  reorderProjects: (reordered: Project[]) => void;
  /** Put `siblings` (the tasks under one main task, or the top level's) in this
   *  order; a main task takes the tasks under it along. */
  reorderTasks: (projectId: string, siblings: readonly Task[]) => void;
  /** Save the order the project's tasks are in now. */
  commitTaskReorder: (projectId: string) => Promise<void>;
  archiveTask: (id: string) => Promise<void>;
  restoreTask: (id: string) => Promise<void>;
  /** Drop the prompt that waits for the task's next start, once the person agreed. */
  dropPendingPrompt: (id: string) => Promise<void>;
  /** Put the task to sleep; `reason` is for telemetry ('manual' by default). */
  closeTask: (id: string, reason?: RendererSleepReason) => Promise<void>;
  /** Rename a task or change its mode or model; returns the updated task. A
   *  session picks the mode and model up when it restarts. */
  updateTask: (
    taskItem: Task,
    patch: Pick<TaskPatch, 'name' | 'permissionMode' | 'model'>,
  ) => Promise<Task | null>;
  /** Whether it was deleted (a failure shows its toast). */
  deleteTask: (taskItem: Task, options?: DeleteTaskOptions) => Promise<boolean>;
  /** Whether it was deleted (a failure shows its toast). */
  deleteProject: (project: Project, options: DeleteProjectOptions) => Promise<boolean>;
  archiveProject: (id: string) => Promise<void>;
  restoreProject: (id: string) => Promise<void>;
  createTask: (options: CreateTaskOptions, projectId?: string) => Promise<boolean>;
  /** Turn a task's Dash access on or off; returns the updated task. A session
   *  picks it up when it restarts (applySessionSetting does that). */
  setDashAccess: (taskItem: Task, enabled: boolean) => Promise<Task | null>;
  /** Change how a task's session launches (extra arguments, …); returns the
   *  updated task. A session picks it up when it restarts. */
  setLaunchOptions: (taskItem: Task, patch: Partial<TaskLaunchOptions>) => Promise<Task | null>;
  /** Move a task under a main task, or out to the top level (null); whether it
   *  was moved (a failure shows its toast). */
  moveTask: (taskItem: Task, mainTaskId: string | null) => Promise<boolean>;
  /** Pin or unpin a task; shown at once, put back (with a toast) if main refuses. */
  setFavorite: (taskItem: Task, favorite: boolean) => Promise<void>;
  /** Show its session as a conversation or in its terminal; null goes by the setting. */
  setShowConversation: (taskItem: Task, shown: boolean | null) => Promise<void>;
  /** Protect the task from agents archiving or deleting it; resolves with the saved task. */
  setProtected: (taskItem: Task, value: boolean) => Promise<Task | null>;
  /** Show or hide one of the task's sidebar tabs (undefined: as the wider levels
   *  say); shown at once, put back (with a toast) if main refuses. */
  setSidebarTab: (taskItem: Task, tab: HideableTab, choice: TabChoice | undefined) => Promise<void>;
}

/** A task let go of its terminals: put to sleep (its agent and shells), or
 *  archived or deleted (its service tabs too, `services`). */
export interface TaskTerminalsReleased {
  taskId: string;
  services: boolean;
}

const releasedListeners = new Set<(released: TaskTerminalsReleased) => void>();

/** The terminal feature listens here and disposes what a task let go of: the
 *  store says so rather than reaching into the terminals itself. */
export function onTaskTerminalsReleased(
  listener: (released: TaskTerminalsReleased) => void,
): () => void {
  releasedListeners.add(listener);
  return () => releasedListeners.delete(listener);
}

function releaseTaskTerminals(taskId: string, services: boolean) {
  for (const listener of releasedListeners) listener({ taskId, services });
}

const createdListeners = new Set<(task: Task) => void>();

/** Heard when a task the person asked for here is made and selected (the sounds
 *  listen); not for one main or the control API made. */
export function onTaskCreated(listener: (task: Task) => void): () => void {
  createdListeners.add(listener);
  return () => createdListeners.delete(listener);
}

const folderListeners = new Set<(path: string) => void>();

/** The editor listens here and closes what it holds of a folder whose task is
 *  gone (archived or deleted), no live task sharing it. */
export function onTaskFolderReleased(listener: (path: string) => void): () => void {
  folderListeners.add(listener);
  return () => folderListeners.delete(listener);
}

/**
 * A load per key where the latest wins (an older response that lands later is
 * stale) and every caller resolves once the latest run has landed: callers
 * read the list next, so a superseded one waits for the list that lands
 * rather than returning before it.
 */
function landingLoads(
  land: (key: string, token: Token) => Promise<void>,
): (key: string) => Promise<void> {
  const loads = new Map<string, { generation: Generation; latest: Promise<void> }>();
  return async (key) => {
    let load = loads.get(key);
    if (!load)
      loads.set(key, (load = { generation: createGeneration(), latest: Promise.resolve() }));
    let run = (load.latest = land(key, load.generation.begin()));
    await run;
    while (run !== load.latest) {
      run = load.latest;
      await run;
    }
  };
}
const loadProjectList = landingLoads((_list, token) => landProjects(token));
const loadProjectTasks = landingLoads(landTasks);
const loadOrchestratorRows = landingLoads((_rows, token) => landOrchestrator(token));

/** A project's tasks, archived ones included, as main has them; none when the read fails. */
async function fetchProjectTasks(projectId: string): Promise<Task[]> {
  const resp = await ipc().invoke('task:list', projectId);
  return resp.success && resp.data ? resp.data : [];
}

const sameTotals = (a: TaskTokenTotals | undefined, b: TaskTokenTotals): boolean =>
  !!a && a.totalTokens === b.totalTokens && a.totalCostUsd === b.totalCostUsd;

/**
 * A project's rows as the store holds them: each Task without its token
 * totals, and `totals` with the rows' totals in and `removed`'s out. An
 * unchanged entry keeps its object, so its readers don't re-render.
 */
function splitTokenTotals(
  rows: StoredTask[],
  totals: Record<string, TaskTokenTotals>,
  removed: Task[],
): { tasks: Task[]; tokenTotals: Record<string, TaskTokenTotals> } {
  const tokenTotals = { ...totals };
  for (const t of removed) delete tokenTotals[t.id];
  const tasks = rows.map(({ totalTokens, totalCostUsd, ...task }) => {
    const next = { totalTokens, totalCostUsd };
    if (!sameTotals(tokenTotals[task.id], next)) tokenTotals[task.id] = next;
    return task;
  });
  return { tasks, tokenTotals };
}

/** Save a patch in main: the updated task, or null after a toast saying why. */
async function updateTask(taskItem: Task, patch: TaskPatch, failure: string): Promise<Task | null> {
  try {
    return await request('task:update', { taskId: taskItem.id, patch });
  } catch (e) {
    toast.failure(failure, e);
    return null;
  }
}

/** Show a change on the held task ahead of main's own list. */
function showTaskPatch(
  { id, projectId }: Task,
  patch: Partial<Pick<Task, 'favorite' | 'sidebarTabs' | 'showConversation'>>,
) {
  useProjects.setState((s) => {
    const patched = (t: Task) => (t.id === id ? { ...t, ...patch } : t);
    if (s.orchestrator?.task.id === id) {
      return { orchestrator: { ...s.orchestrator, task: patched(s.orchestrator.task) } };
    }
    const list = s.tasksByProject[projectId];
    return list ? { tasksByProject: { ...s.tasksByProject, [projectId]: list.map(patched) } } : {};
  });
}

/** Save a patch already shown on the held task. Refused, the task is read from main again: what
 *  the store held before can itself be a change main then refused. */
async function saveShown(
  taskItem: Task,
  patch: Pick<TaskPatch, 'favorite' | 'sidebarTabs' | 'showConversation'>,
  failure: string,
): Promise<void> {
  if (await updateTask(taskItem, patch, failure)) return;
  const { orchestrator, loadOrchestrator, loadTasks } = useProjects.getState();
  if (orchestrator?.task.id === taskItem.id) await loadOrchestrator();
  else await loadTasks(taskItem.projectId);
}

/** UI cleanup for a task main deleted; its snapshot goes so a new task in its cwd starts fresh. */
function forgetDeletedTask(task: Task) {
  const taskId = task.id;
  releaseTaskTerminals(taskId, true);
  void ipc().invoke('pty:clearSnapshot', taskId);
  if (useProjects.getState().activeTaskId === taskId) useProjects.getState().setActiveTask(null);
  releaseTaskFolder(task);
}

/** UI cleanup for a task main archived. */
function forgetArchivedTask(task: Task) {
  releaseTaskTerminals(task.id, true);
  releaseTaskFolder(task);
}

/** A gone task's folder is free, unsaved edits and all (its worktree is
 *  archived or deleted), unless a live task shares it. */
function releaseTaskFolder(task: Task) {
  const shared = Object.values(useProjects.getState().tasksByProject).some((list) =>
    list.some((t) => t.id !== task.id && !t.archivedAt && t.path === task.path),
  );
  if (!shared) for (const listener of folderListeners) listener(task.path);
}

/** Sort projects by the saved projectOrder, pruning stale ids from storage. */
function applyProjectOrder(projectList: Project[]): Project[] {
  const order = storage.get(PROJECT_ORDER);
  if (order.length === 0) return projectList;
  const validIds = new Set(projectList.map((p) => p.id));
  const cleanOrder = order.filter((id) => validIds.has(id));
  if (cleanOrder.length !== order.length) storage.set(PROJECT_ORDER, cleanOrder);
  const orderMap = new Map(cleanOrder.map((id, i) => [id, i]));
  return [...projectList].sort(
    (a, b) => (orderMap.get(a.id) ?? Infinity) - (orderMap.get(b.id) ?? Infinity),
  );
}

export type ProjectsStore = ProjectsState & ProjectsActions;

/** A move between the person's own projects: the orchestrator's is none. */
function trackProjectSwitch(prev: string | null, id: string | null) {
  if (id && prev && id !== prev && !isOrchestratorProject(id) && !isOrchestratorProject(prev))
    track('project_switched');
}

/** Select a project and a task of it, or none, in one write: a rule that follows
 *  the selection never sees one without the other. */
function select(projectId: string | null, taskId: string | null) {
  const from = useProjects.getState().activeProjectId;
  persistActive(ACTIVE_PROJECT_ID, projectId);
  persistActive(ACTIVE_TASK_ID, taskId);
  useProjects.setState({ activeProjectId: projectId, activeTaskId: taskId });
  trackProjectSwitch(from, projectId);
}

/** A project that is going away, if it is the one shown, gives way to the first other listed. */
function leaveProject(id: string) {
  const { activeProjectId, projects, showProject } = useProjects.getState();
  if (activeProjectId === id) showProject(projects.find((p) => p.id !== id)?.id ?? null);
}

/** Fetch the orchestrator's rows and apply them, unless a later load began meanwhile. */
async function landOrchestrator(token: Token): Promise<void> {
  const resp = await ipc().invoke('task:orchestrator');
  if (!token.current || !resp.success) return;
  const rows = useSettings.getState().orchestratorEnabled ? resp.data : null;
  // Known gone here, where deselectVanishedTask can't tell an empty project
  // list from one not loaded yet.
  const { activeTaskId, setActiveTask } = useProjects.getState();
  if (!rows && activeTaskId && isOrchestratorTask(activeTaskId)) setActiveTask(null);
  useProjects.setState((s) => {
    if (!rows) return { orchestrator: null };
    const { tasks, tokenTotals } = splitTokenTotals([rows.task], s.tokenTotals, []);
    return { orchestrator: { project: rows.project, task: tasks[0]! }, tokenTotals };
  });
}

/** Fetch the project list and apply it, unless a later loadProjects call began
 *  meanwhile. The orchestrator lands first, so a selection of it is kept. */
async function landProjects(token: Token): Promise<void> {
  const [resp] = await Promise.all([ipc().invoke('project:list'), loadOrchestratorRows('rows')]);
  if (!token.current || !resp.success) return;
  const all = resp.data;
  const projects = all.filter((p) => !p.archivedAt);
  const archivedProjects = all
    .filter((p) => p.archivedAt)
    .sort((a, b) => a.name.localeCompare(b.name));
  useProjects.setState((s) => {
    // Drop the tasks of projects that left the list (archived) so nothing
    // keeps rendering or polling them.
    const ids = new Set(projects.map((p) => p.id));
    const tasksByProject = Object.fromEntries(
      Object.entries(s.tasksByProject).filter(([id]) => ids.has(id)),
    );
    // Their totals too, and any a push brought for a task never loaded:
    // loadTasks reads them afresh from main.
    const kept = new Set(Object.values(tasksByProject).flatMap((list) => list.map((t) => t.id)));
    if (s.orchestrator) kept.add(s.orchestrator.task.id);
    const tokenTotals = Object.fromEntries(
      Object.entries(s.tokenTotals).filter(([id]) => kept.has(id)),
    );
    // A project that left the list never gets its row: drop its reveal.
    const justCreatedProjectId =
      s.justCreatedProjectId && ids.has(s.justCreatedProjectId) ? s.justCreatedProjectId : null;
    return {
      projects: applyProjectOrder(projects),
      archivedProjects,
      projectsLoaded: true,
      tasksByProject,
      tokenTotals,
      justCreatedProjectId,
    };
  });
  if (projects.length > 0) {
    const s = useProjects.getState();
    if (!s.activeProjectId || !selectProjectById(s, s.activeProjectId)) {
      s.setActiveProject(projects[0]!.id);
    }
  }
}

/** Fetch a project's tasks and apply them, or say why they didn't load, unless a
 *  later loadTasks call for it began meanwhile. */
async function landTasks(projectId: string, token: Token): Promise<void> {
  let rows: StoredTask[];
  try {
    rows = await request('task:list', projectId);
  } catch (e) {
    if (!token.current) return;
    const name = selectProjectById(useProjects.getState(), projectId)?.name;
    toast.failure(name ? `Failed to load ${name}'s tasks` : 'Failed to load tasks', e);
    return;
  }
  // A stale list would read a task created since as deleted.
  if (!token.current) return;
  const state = useProjects.getState();
  // The list holds archived tasks too, so a task that left it was deleted.
  const kept = new Set(rows.map((t) => t.id));
  const removed = (state.tasksByProject[projectId] ?? []).filter((t) => !kept.has(t.id));
  // Main ended a newly archived task's terminals (from the sidebar or the
  // control API); drop their sessions so a restore starts fresh ones.
  const wasLive = new Set(selectLiveTasks(state, projectId).map((t) => t.id));
  const archived = rows.filter((t) => t.archivedAt && wasLive.has(t.id));
  useProjects.setState((s) => {
    const { tasks, tokenTotals } = splitTokenTotals(rows, s.tokenTotals, removed);
    return { tasksByProject: { ...s.tasksByProject, [projectId]: tasks }, tokenTotals };
  });
  for (const t of removed) forgetDeletedTask(t);
  for (const t of archived) forgetArchivedTask(t);
}

export const useProjects = create<ProjectsStore>((set, get) => ({
  projects: [],
  archivedProjects: [],
  projectsLoaded: false,
  tasksByProject: {},
  tokenTotals: {},
  orchestrator: null,
  // The stored selection comes in with `projectsModule`, not on import.
  activeProjectId: null,
  activeTaskId: null,
  isCreatingTask: false,
  archivingTaskIds: {},
  justCreatedProjectId: null,

  setActiveProject: (id) => {
    const s = get();
    const prev = s.activeProjectId;
    // The active task belongs to the active project: a switch leaves another
    // project's task, in the same write, so nothing shows a task under a
    // project not its own. A task not loaded yet (a restored selection) stays
    // until the lists can tell (deselectVanishedTask).
    const owner = s.activeTaskId ? selectTaskById(s, s.activeTaskId)?.projectId : undefined;
    const leavesTask = owner !== undefined && owner !== id;
    persistActive(ACTIVE_PROJECT_ID, id);
    if (leavesTask) persistActive(ACTIVE_TASK_ID, null);
    set(leavesTask ? { activeProjectId: id, activeTaskId: null } : { activeProjectId: id });
    trackProjectSwitch(prev, id);
  },
  setActiveTask: (id) => {
    const { activeProjectId, projects } = get();
    // The orchestrator's project has nothing to show but its task.
    const leavesProject = !id && activeProjectId && isOrchestratorProject(activeProjectId);
    select(leavesProject ? (projects[0]?.id ?? null) : activeProjectId, id);
  },
  selectTask: (projectId, taskId) => {
    select(projectId, taskId);
    useSettings.getState().setRotationExclusions((prev) => withoutTask(prev, taskId));
  },
  showProject: (id) => select(id, null),
  clearJustCreatedProject: () => set({ justCreatedProjectId: null }),

  loadProjects: () => loadProjectList('projects'),
  loadTasks: (projectId) => loadProjectTasks(projectId),
  loadOrchestrator: () => loadOrchestratorRows('rows'),
  reorderProjects: (reordered) => {
    set({ projects: reordered });
    storage.set(
      PROJECT_ORDER,
      reordered.map((p) => p.id),
    );
  },
  reorderTasks: (projectId, siblings) =>
    set((s) => {
      const live = selectLiveTasks(s, projectId);
      const listed = new Set(live.map((t) => t.id));
      // A task deleted since the drag drew its rows has no place to take.
      const order = siblings.filter((t) => listed.has(t.id));
      const moved = new Set(order.map((t) => t.id));
      const reordered = live.map((t) => (moved.has(t.id) ? order.shift()! : t));
      const archived = selectArchivedTasks(s, projectId);
      return { tasksByProject: { ...s.tasksByProject, [projectId]: [...reordered, ...archived] } };
    }),
  commitTaskReorder: async (projectId) => {
    try {
      await request(
        'task:reorder',
        projectId,
        selectLiveTasks(get(), projectId).map((t) => t.id),
      );
    } catch (e) {
      toast.failure('Failed to save task order', e);
      // Through loadTasks, so a newer load's list is not overwritten (race #26).
      await get().loadTasks(projectId);
    }
  },
  openCreatedProject: async (projectId) => {
    await get().loadProjects();
    get().showProject(projectId);
    set({ justCreatedProjectId: projectId });
  },
  applyTokenStats: ({ taskId, totalTokens, totalCostUsd }) =>
    set((s) => {
      const next = { totalTokens, totalCostUsd };
      if (sameTotals(s.tokenTotals[taskId], next)) return s;
      return { tokenTotals: { ...s.tokenTotals, [taskId]: next } };
    }),
  // Archive, restore, delete and the Dash-access flag reload the task list
  // through main's `task:changed` push (projectsModule), not here.
  // A protected task, or one with tasks under it, is archived by a person only
  // after a confirm that says so and asks what becomes of those (`archiveConfirm`).
  archiveTask: async (id) => {
    // In flight from the confirm on, so a second archive meanwhile asks nothing.
    if (get().archivingTaskIds[id]) return;
    set((s) => ({ archivingTaskIds: { ...s.archivingTaskIds, [id]: true } }));
    try {
      const task = selectTaskById(get(), id);
      const under = task ? selectTasksUnder(get(), task) : [];
      const ask = task && archiveConfirm(task, under);
      const answer = ask ? await confirmWith(ask) : null;
      if (answer && !answer.confirmed) return;
      await request(
        'task:archive',
        id,
        under.length > 0
          ? { tasksUnder: answer?.checked ? ('archive' as const) : ('moveOut' as const) }
          : undefined,
      );
    } catch (e) {
      toast.failure('Failed to archive task', e);
    } finally {
      set((s) => {
        const archiving = { ...s.archivingTaskIds };
        delete archiving[id];
        return { archivingTaskIds: archiving };
      });
    }
  },
  restoreTask: async (id) => {
    try {
      await request('task:restore', id);
    } catch (e) {
      toast.failure('Failed to restore task', e);
      return;
    }
    const task = selectTaskById(get(), id);
    if (!task?.pendingPrompt) return;
    // Opening it starts its session, so this is where it can still be dropped.
    toast.info(`${task.name} still has a prompt to send`, {
      description: 'Claude never got it. It goes as soon as you open the task.',
      whole: task.pendingPrompt,
      key: `pending-prompt:${id}`,
      lasting: true,
      action: { label: 'Drop it', onClick: () => void get().dropPendingPrompt(id) },
    });
  },
  dropPendingPrompt: async (taskId) => {
    const agreed = await confirm({
      title: 'Drop this prompt?',
      message: 'It was never sent to Claude, and Dash keeps no copy of it.',
      confirmLabel: 'Drop prompt',
      destructive: true,
    });
    if (!agreed) return;
    try {
      const { dropped } = await request('task:dropPendingPrompt', { taskId });
      if (!dropped) toast.info('The prompt was sent already');
    } catch (e) {
      toast.failure('The prompt was not dropped', e);
    }
  },
  closeTask: async (id, reason = 'manual') => {
    releaseTaskTerminals(id, false);
    void ipc().invoke('pty:clearSnapshot', id);
    if (get().activeTaskId === id) get().setActiveTask(null);
    // "Put to sleep" = `claude stop` under the supervisor. A bare `pty:kill` only
    // detaches the attach client and leaves the session running.
    try {
      await request('pty:stopSession', id, reason);
    } catch (e) {
      toast.failure('Failed to put task to sleep', e);
    }
  },
  updateTask: (taskItem, patch) => updateTask(taskItem, patch, 'Failed to save task'),
  deleteTask: async (taskItem, options) => {
    // Main removes the worktree (as the dialog asked; branches only when Dash
    // created them), the supervisor session and the row.
    try {
      await request('task:delete', taskItem.id, options);
    } catch (e) {
      toast.failure('Failed to delete task', e);
      return false;
    }
    forgetDeletedTask(taskItem);
    return true;
  },
  deleteProject: async (project, options) => {
    // Main deletes each task as a single delete would (session, terminals,
    // worktree); an archived project's tasks aren't loaded here, so fetch
    // them for the pane cleanup.
    let projectTasks = get().tasksByProject[project.id];
    projectTasks ??= await fetchProjectTasks(project.id);
    try {
      await request('project:delete', project.id, {
        deleteWorktreeDir: options.deleteWorktreeDirs,
        deleteLocalBranch: options.deleteLocalBranches,
        deleteRemoteBranch: options.deleteRemoteBranches,
      });
    } catch (e) {
      toast.failure('Failed to delete project', e);
      return false;
    }
    // First, as each task forgotten below would be deselected by itself.
    leaveProject(project.id);
    for (const t of projectTasks) forgetDeletedTask(t);
    set((s) => {
      const next = { ...s.tasksByProject };
      delete next[project.id];
      return { tasksByProject: next };
    });
    await get().loadProjects();
    return true;
  },
  archiveProject: async (id) => {
    const projectTasks = get().tasksByProject[id] ?? [];
    try {
      await request('project:archive', id);
    } catch (e) {
      toast.failure('Failed to archive project', e);
      return;
    }
    for (const t of projectTasks) releaseTaskTerminals(t.id, false);
    leaveProject(id);
    await get().loadProjects();
  },
  restoreProject: async (id) => {
    try {
      await request('project:restore', id);
    } catch (e) {
      toast.failure('Failed to restore project', e);
      return;
    }
    await get().loadProjects();
  },
  createTask: async (options, projectId) => {
    const targetProjectId = projectId ?? get().activeProjectId;
    if (!targetProjectId) return false;

    set({ isCreatingTask: true });
    try {
      // Main does the work (worktree, row, ports, first prompt, reserve refill,
      // branch comments); what's left here is UI.
      let result: CreateTaskResult & LinkedItemsShortfall;
      try {
        result = await request('task:create', { ...options, projectId: targetProjectId });
      } catch (e) {
        toast.failure('Failed to create task', e);
        return false;
      }
      const { task: created } = result;
      const { linkedItems } = options;
      if (linkedItems && linkedItems.length > 0) notifyContextInjected(linkedItems, result);

      // Reload here as well as on main's `task:changed` push: the push's
      // reload may land after the selection below, and the new task must be
      // in the list before it is selected.
      await get().loadTasks(targetProjectId);
      get().selectTask(targetProjectId, created.id);

      for (const listener of createdListeners) listener(created);
      return true;
    } finally {
      set({ isCreatingTask: false });
    }
  },
  setDashAccess: (taskItem, enabled) =>
    updateTask(taskItem, { dashAccess: enabled }, 'Failed to change Dash access'),
  setLaunchOptions: (taskItem, patch) =>
    updateTask(taskItem, { launchOptions: patch }, 'Failed to save the task settings'),
  setProtected: (taskItem, value) =>
    updateTask(taskItem, { protected: value }, 'Failed to change the protection'),
  setSidebarTab: (taskItem, tab, choice) => {
    // Shown on the store's task, not the caller's: a pick made before this one
    // may not have reached what the caller rendered.
    const { sidebarTabs } = selectTaskById(get(), taskItem.id) ?? taskItem;
    showTaskPatch(taskItem, { sidebarTabs: withTabChoice(sidebarTabs, tab, choice) });
    return saveShown(
      taskItem,
      { sidebarTabs: { [tab]: choice ?? null } },
      'Failed to change the sidebar’s tabs',
    );
  },
  moveTask: async (taskItem, mainTaskId) =>
    (await updateTask(taskItem, { parentTaskId: mainTaskId }, 'Failed to move task')) !== null,
  setFavorite: (taskItem, favorite) => {
    showTaskPatch(taskItem, { favorite });
    return saveShown(taskItem, { favorite }, 'Failed to change the favourite');
  },
  setShowConversation: (taskItem, showConversation) => {
    showTaskPatch(taskItem, { showConversation });
    return saveShown(taskItem, { showConversation }, 'The session was not switched');
  },
}));

// ── Selectors ───────────────────────────────────────────────
type ProjectLookupState = Pick<ProjectsState, 'projects' | 'orchestrator'>;

/** A listed project by id, or the orchestrator's, which no list holds; the
 *  stored object: no useShallow. */
export const selectProjectById = (s: ProjectLookupState, id: string): Project | undefined =>
  s.projects.find((p) => p.id === id) ??
  (s.orchestrator?.project.id === id ? s.orchestrator.project : undefined);

export const selectActiveProject = (s: ProjectsState): Project | null =>
  (s.activeProjectId && selectProjectById(s, s.activeProjectId)) || null;

/**
 * Whether the project is a git checkout (main keeps `isGitRepo` in step with
 * its `.git`): the one test of whether its tasks get git's views and polling.
 * An archived project answers for itself. Before the list has loaded, a
 * project not in it counts as git, so boot shows no plain-folder views
 * first; once it has, one in neither list is no project to poll.
 */
export const selectProjectHasGit = (
  s: ProjectLookupState & Pick<ProjectsState, 'archivedProjects' | 'projectsLoaded'>,
  projectId: string | null | undefined,
): boolean => {
  const project = projectId
    ? (selectProjectById(s, projectId) ?? s.archivedProjects.find((p) => p.id === projectId))
    : undefined;
  return project?.isGitRepo ?? !s.projectsLoaded;
};

type TaskLookupState = Pick<ProjectsState, 'tasksByProject' | 'orchestrator'>;
type TaskListState = Pick<ProjectsState, 'tasksByProject'>;

/** A listed project's task, else the orchestrator's, which no list holds. */
function findTask(s: TaskLookupState, match: (t: Task) => boolean): Task | undefined {
  for (const tasks of Object.values(s.tasksByProject)) {
    const found = tasks.find(match);
    if (found) return found;
  }
  const own = s.orchestrator?.task;
  return own && match(own) ? own : undefined;
}

/** Every task: each listed project's (archived included) and the
 *  orchestrator's; a fresh array: read it with useShallow. */
export const selectAllTasks = (s: TaskLookupState): Task[] => {
  const listed = Object.values(s.tasksByProject).flat();
  return s.orchestrator ? [...listed, s.orchestrator.task] : listed;
};

/** The task with this id, in any project (archived included) or the
 *  orchestrator's; the stored object: no useShallow. */
export const selectTaskById = (s: TaskLookupState, id: string): Task | undefined =>
  findTask(s, (t) => t.id === id);

/**
 * The task whose worktree is at `path`, in any project (archived included).
 * Tasks with no branch share a folder (folderSharing): of several there,
 * `preferId`'s when it is one of them.
 */
export const selectTaskByPath = (
  s: TaskLookupState,
  path: string,
  preferId?: string | null,
): Task | undefined => {
  const preferred = preferId ? selectTaskById(s, preferId) : undefined;
  return preferred?.path === path ? preferred : findTask(s, (t) => t.path === path);
};

/** The task's token totals, or none before its project's tasks load; the stored object: no useShallow. */
export const selectTokenTotals = (
  s: Pick<ProjectsState, 'tokenTotals'>,
  taskId: string,
): TaskTokenTotals | undefined => s.tokenTotals[taskId];

export const selectActiveTask = (s: ProjectsState): Task | null =>
  s.activeTaskId ? (selectTaskById(s, s.activeTaskId) ?? null) : null;

/** A project's live tasks, in the sidebar's order (a main task, then the tasks
 *  under it, folded or not); a fresh array: read it with useShallow. */
export const selectLiveTasks = (s: TaskListState, projectId: string | null | undefined): Task[] =>
  inGroupOrder(projectId ? (s.tasksByProject[projectId] ?? []) : []);

/** The main task `task` is under; the stored object: no useShallow. */
export const selectMainTask = (s: TaskListState, task: Task): Task | undefined =>
  mainTaskOf(s.tasksByProject[task.projectId] ?? [], task.id);

/** The open tasks under `task`; a fresh array: read it with useShallow. */
export const selectTasksUnder = (s: TaskListState, task: Task): Task[] =>
  tasksUnder(s.tasksByProject[task.projectId] ?? [], task.id);

/** The project's tasks have loaded: till then an empty list doesn't mean it has none. */
export const selectTasksLoaded = (s: TaskListState, projectId: string): boolean =>
  projectId in s.tasksByProject;

/** A project's archived tasks; a fresh array: read it with useShallow. */
export const selectArchivedTasks = (
  s: TaskListState,
  projectId: string | null | undefined,
): Task[] => (projectId ? (s.tasksByProject[projectId] ?? []) : []).filter((t) => t.archivedAt);

/** The active project's live tasks; a fresh array: read it with useShallow. */
export const selectActiveProjectTasks = (s: ProjectsState): Task[] =>
  selectLiveTasks(s, s.activeProjectId);
