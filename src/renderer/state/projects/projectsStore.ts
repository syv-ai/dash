import { create } from 'zustand';
import { protectedArchiveConfirm } from './protectedTask';
import type {
  Project,
  Task,
  BranchInfo,
  DeleteTaskOptions,
  TaskLaunchOptions,
  TaskPatch,
  RendererSleepReason,
  CreateTaskOptions,
  LinkedItem,
  StoredTask,
  TaskTokenTotals,
  TokenStatsUpdate,
} from '@shared/types';
import type { DeleteProjectOptions } from '@shared/taskOptions';
import {
  playPeonSound,
  track,
  toast,
  confirm,
  ipc,
  storage,
  type StorageKey,
} from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';

/** Toast shown after a task is created with linked issues/work-items whose
 *  context will be injected by the SessionStart hook. The ids are plain text:
 *  the links already sit on the task. */
function notifyContextInjected(linkedItems: LinkedItem[]) {
  const maxVisible = 3;
  const ids = linkedItems.slice(0, maxVisible).map((item) => `#${item.id}`);
  const overflow = linkedItems.length - maxVisible;
  if (overflow > 0) ids.push(`+${overflow} more`);
  toast.info('Context injected', { meta: ids.join(' ') });
}

export interface ProjectsState {
  /** Projects in the project list. Archived ones live in `archivedProjects`
   *  only, so everything that walks `projects` skips them. */
  projects: Project[];
  archivedProjects: Project[];
  tasksByProject: Record<string, Task[]>;
  /** Each task's token totals by task id, kept off its Task so a recompute
   *  re-renders only the views that show them (D203). */
  tokenTotals: Record<string, TaskTokenTotals>;
  activeProjectId: string | null;
  activeTaskId: string | null;
  branchesByProject: Record<string, BranchInfo[]>;
  ghAvailable: boolean;
  adoConfiguredById: Record<string, boolean>;
  availableIDEs: Array<{ id: string; label: string }>;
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
  setProjects: (projects: Project[]) => void;
  setActiveProject: (id: string | null) => void;
  setActiveTask: (id: string | null) => void;
  /** A person picked this task: select it and its project, and bring it back
   *  into the rotation if it was excluded. */
  selectTask: (projectId: string, taskId: string) => void;
  setJustCreatedProject: (id: string | null) => void;
  clearJustCreatedProject: () => void;
  /** Ask main again, never from its cache, whether gh has a login for its
   *  default host (`gh auth token`, a process spawn): at boot, and when the
   *  person says they signed in. */
  checkGh: () => Promise<void>;
  /** Whether Dash has a credential for the project's Azure DevOps (a saved
   *  PAT, or the Azure CLI's login); `afresh` asks az again, past main's cache. */
  checkAdo: (projectId: string, afresh?: boolean) => Promise<void>;
  setAdoConfigured: (projectId: string, v: boolean) => void;
  setBranchesForProject: (projectId: string, branches: BranchInfo[]) => void;
  setAvailableIDEs: (list: Array<{ id: string; label: string }>) => void;
  /** Latest wins: a list that an overlapping load overtook is dropped. */
  loadProjects: () => Promise<void>;
  /** Latest wins per project. */
  loadTasks: (projectId: string) => Promise<void>;
  /** A project the wizard just created: list it, select it and flag it for the sidebar's scroll. */
  openCreatedProject: (projectId: string) => Promise<void>;
  /** A task's token totals changed (main's push): update its entry, only on a change. */
  applyTokenStats: (update: TokenStatsUpdate) => void;
  reorderProjects: (reordered: Project[]) => void;
  reorderTasks: (projectId: string, reordered: Task[]) => void;
  commitTaskReorder: (projectId: string, reordered: Task[]) => Promise<void>;
  archiveTask: (id: string) => Promise<void>;
  restoreTask: (id: string) => Promise<void>;
  /** Put the task to sleep; `reason` is for telemetry ('manual' by default). */
  closeTask: (id: string, reason?: RendererSleepReason) => Promise<void>;
  updateTask: (taskItem: Task, patch: Partial<Task>) => Promise<Task | null>;
  /** Whether it was deleted (a failure shows its toast). */
  deleteTask: (taskItem: Task, options?: DeleteTaskOptions) => Promise<boolean>;
  /** Whether it was deleted (a failure shows its toast). */
  deleteProject: (project: Project, options: DeleteProjectOptions) => Promise<boolean>;
  archiveProject: (id: string) => Promise<void>;
  restoreProject: (id: string) => Promise<void>;
  createTask: (options: CreateTaskOptions, projectId?: string) => Promise<boolean>;
  /** Turn a task's Dash access on or off; returns the updated task. A session
   *  picks it up when it restarts (changeSessionSetting does that). */
  setDashAccess: (taskItem: Task, enabled: boolean) => Promise<Task | null>;
  /** Change how a task's session launches (extra arguments, …); returns the
   *  updated task. A session picks it up when it restarts. */
  setLaunchOptions: (taskItem: Task, patch: Partial<TaskLaunchOptions>) => Promise<Task | null>;
  /** Pin or unpin a task; shown at once, put back (with a toast) if main refuses. */
  setFavorite: (taskItem: Task, favorite: boolean) => Promise<void>;
  /** Protect the task from agents archiving or deleting it; resolves with the saved task. */
  setProtected: (taskItem: Task, value: boolean) => Promise<Task | null>;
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

const folderListeners = new Set<(path: string) => void>();

/** The editor listens here and closes what it holds of a folder whose task is
 *  gone (archived or deleted), no live task sharing it. */
export function onTaskFolderReleased(listener: (path: string) => void): () => void {
  folderListeners.add(listener);
  return () => folderListeners.delete(listener);
}

/** Per project, the latest loadTasks call; an older response that lands later is stale. */
const taskLoadSeq = new Map<string, number>();
/** The latest loadProjects call, likewise, and its run: a superseded call joins it. */
let projectsLoadSeq = 0;
let latestProjectsLoad: Promise<void> = Promise.resolve();

/** A project's tasks, archived ones included, as main has them; none when the read fails. */
async function fetchProjectTasks(projectId: string): Promise<Task[]> {
  const resp = await ipc().getTasks(projectId);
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
  const resp = await ipc().updateTask({ taskId: taskItem.id, patch });
  if (resp.success && resp.data) return resp.data;
  toast.error(resp.error || failure);
  return null;
}

/** UI cleanup for a task main deleted; its snapshot goes so a new task in its cwd starts fresh. */
function forgetDeletedTask(task: Task) {
  const taskId = task.id;
  releaseTaskTerminals(taskId, true);
  void ipc().ptyClearSnapshot(taskId);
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

/** Fetch the project list and apply it, unless a later loadProjects call began meanwhile. */
async function landProjects(seq: number): Promise<void> {
  const resp = await ipc().getProjects();
  if (seq !== projectsLoadSeq) return;
  if (!resp.success || !resp.data) return;
  // On Windows, older projects may have been saved with the full path as the
  // name; derive the folder name so the sidebar shows short names.
  const all = resp.data.map((p) => {
    const looksLikePath = p.name.includes('\\') || p.name.includes('/');
    return looksLikePath ? { ...p, name: p.name.split(/[\\/]/).pop() || p.name } : p;
  });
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
    const tokenTotals = Object.fromEntries(
      Object.entries(s.tokenTotals).filter(([id]) => kept.has(id)),
    );
    // A project that left the list never gets its row: drop its reveal.
    const justCreatedProjectId =
      s.justCreatedProjectId && ids.has(s.justCreatedProjectId) ? s.justCreatedProjectId : null;
    return {
      projects: applyProjectOrder(projects),
      archivedProjects,
      tasksByProject,
      tokenTotals,
      justCreatedProjectId,
    };
  });
  if (projects.length > 0) {
    const prev = useProjects.getState().activeProjectId;
    if (!prev || !projects.some((p) => p.id === prev)) {
      useProjects.getState().setActiveProject(projects[0]!.id);
    }
  }
}

export const useProjects = create<ProjectsStore>((set, get) => ({
  projects: [],
  archivedProjects: [],
  tasksByProject: {},
  tokenTotals: {},
  // The stored selection comes in with `projectsModule`, not on import.
  activeProjectId: null,
  activeTaskId: null,
  branchesByProject: {},
  ghAvailable: false,
  adoConfiguredById: {},
  availableIDEs: [],
  isCreatingTask: false,
  archivingTaskIds: {},
  justCreatedProjectId: null,

  setProjects: (projects) => set({ projects }),
  setActiveProject: (id) => {
    const prev = get().activeProjectId;
    persistActive(ACTIVE_PROJECT_ID, id);
    set({ activeProjectId: id });
    if (id && prev && id !== prev) track('project_switched');
  },
  setActiveTask: (id) => {
    persistActive(ACTIVE_TASK_ID, id);
    set({ activeTaskId: id });
  },
  selectTask: (projectId, taskId) => {
    get().setActiveProject(projectId);
    get().setActiveTask(taskId);
    useSettings.getState().setRotationExclusions((prev) => {
      if (!prev.has(taskId)) return prev;
      const next = new Set(prev);
      next.delete(taskId);
      return next;
    });
  },
  setJustCreatedProject: (id) => set({ justCreatedProjectId: id }),
  clearJustCreatedProject: () => set({ justCreatedProjectId: null }),
  checkGh: async () => {
    const r = await ipc().githubCheckAvailable();
    if (r.success) set({ ghAvailable: !!r.data });
  },
  checkAdo: async (projectId, afresh = false) => {
    const r = await ipc().adoCheckConfigured(projectId, afresh);
    if (r.success) get().setAdoConfigured(projectId, !!r.data);
  },
  setAdoConfigured: (projectId, v) =>
    set((s) => ({ adoConfiguredById: { ...s.adoConfiguredById, [projectId]: v } })),
  setBranchesForProject: (projectId, branches) =>
    set((s) => ({ branchesByProject: { ...s.branchesByProject, [projectId]: branches } })),
  setAvailableIDEs: (list) => set({ availableIDEs: list }),

  loadProjects: async () => {
    const seq = ++projectsLoadSeq;
    let run = (latestProjectsLoad = landProjects(seq));
    await run;
    // Superseded: the caller reads the list, so wait for the one that lands.
    while (run !== latestProjectsLoad) {
      run = latestProjectsLoad;
      await run;
    }
  },
  loadTasks: async (projectId) => {
    const seq = (taskLoadSeq.get(projectId) ?? 0) + 1;
    taskLoadSeq.set(projectId, seq);
    const resp = await ipc().getTasks(projectId);
    // A stale list would read a task created since as deleted.
    if (taskLoadSeq.get(projectId) !== seq) return;
    if (resp.success && resp.data) {
      // The list holds archived tasks too, so a task that left it was deleted.
      const kept = new Set(resp.data.map((t) => t.id));
      const previous = useProjects.getState().tasksByProject[projectId] ?? [];
      const removed = previous.filter((t) => !kept.has(t.id));
      // Main ended a newly archived task's terminals (from the sidebar or the
      // control API); drop their sessions so a restore starts fresh ones.
      const wasActive = new Set(previous.filter((t) => !t.archivedAt).map((t) => t.id));
      const archived = resp.data.filter((t) => t.archivedAt && wasActive.has(t.id));
      set((s) => {
        const { tasks, tokenTotals } = splitTokenTotals(resp.data!, s.tokenTotals, removed);
        return { tasksByProject: { ...s.tasksByProject, [projectId]: tasks }, tokenTotals };
      });
      for (const t of removed) forgetDeletedTask(t);
      for (const t of archived) forgetArchivedTask(t);
    }
  },
  reorderProjects: (reordered) => {
    set({ projects: reordered });
    storage.set(
      PROJECT_ORDER,
      reordered.map((p) => p.id),
    );
  },
  reorderTasks: (projectId, reordered) =>
    set((s) => {
      const current = s.tasksByProject[projectId] || [];
      const archived = current.filter((t) => t.archivedAt);
      return { tasksByProject: { ...s.tasksByProject, [projectId]: [...reordered, ...archived] } };
    }),
  commitTaskReorder: async (projectId, reordered) => {
    const resp = await ipc().reorderTasks(
      projectId,
      reordered.map((t) => t.id),
    );
    if (resp.success) return;
    console.error('Failed to persist task reorder:', resp.error);
    toast.error('Failed to save task order');
    // Through loadTasks, so a newer load's list is not overwritten (race #26).
    await get().loadTasks(projectId);
  },
  openCreatedProject: async (projectId) => {
    await get().loadProjects();
    get().setActiveTask(null);
    get().setActiveProject(projectId);
    get().setJustCreatedProject(projectId);
  },
  applyTokenStats: ({ taskId, totalTokens, totalCostUsd }) =>
    set((s) => {
      const next = { totalTokens, totalCostUsd };
      if (sameTotals(s.tokenTotals[taskId], next)) return s;
      return { tokenTotals: { ...s.tokenTotals, [taskId]: next } };
    }),
  // Archive, restore, delete and the Dash-access flag reload the task list
  // through main's `tasks:changed` push (App.tsx), not here.
  // A protected task is archived by a person only after a confirm that says so.
  archiveTask: async (id) => {
    // In flight from the confirm on, so a second archive meanwhile asks nothing.
    if (get().archivingTaskIds[id]) return;
    set((s) => ({ archivingTaskIds: { ...s.archivingTaskIds, [id]: true } }));
    try {
      const task = selectTaskById(get(), id);
      if (task?.protected && !(await confirm(protectedArchiveConfirm(task.name)))) return;
      await ipc().archiveTask(id);
    } finally {
      set((s) => {
        const archiving = { ...s.archivingTaskIds };
        delete archiving[id];
        return { archivingTaskIds: archiving };
      });
    }
  },
  restoreTask: async (id) => {
    await ipc().restoreTask(id);
  },
  closeTask: async (id, reason = 'manual') => {
    releaseTaskTerminals(id, false);
    void ipc().ptyClearSnapshot(id);
    if (useProjects.getState().activeTaskId === id) useProjects.getState().setActiveTask(null);
    // "Put to sleep" = `claude stop` under the supervisor. A bare ptyKill only
    // detaches the attach client and leaves the session running.
    const resp = await ipc().ptyStopSession(id, reason);
    if (!resp.success) toast.error(resp.error || 'Failed to put task to sleep');
  },
  updateTask: async (taskItem, patch) => {
    const resp = await ipc().saveTask({
      id: taskItem.id,
      projectId: taskItem.projectId,
      name: patch.name ?? taskItem.name,
      branch: taskItem.branch,
      path: taskItem.path,
      useWorktree: taskItem.useWorktree,
      permissionMode: patch.permissionMode ?? taskItem.permissionMode,
      model: patch.model ?? taskItem.model,
      branchCreatedByDash: taskItem.branchCreatedByDash,
      linkedItems: taskItem.linkedItems,
    });
    if (!resp.success || !resp.data) {
      toast.error(resp.error || 'Failed to save task');
      return null;
    }
    await useProjects.getState().loadTasks(taskItem.projectId);
    return resp.data;
  },
  deleteTask: async (taskItem, options) => {
    // Main removes the worktree (as the dialog asked; branches only when Dash
    // created them), the supervisor session and the row.
    const resp = await ipc().deleteTask(taskItem.id, options);
    if (!resp.success) {
      toast.error(resp.error || 'Failed to delete task');
      return false;
    }
    forgetDeletedTask(taskItem);
    return true;
  },
  deleteProject: async (project, options) => {
    // Main deletes each task as a single delete would (session, terminals,
    // worktree); an archived project's tasks aren't loaded here, so fetch
    // them for the pane cleanup.
    let projectTasks = useProjects.getState().tasksByProject[project.id];
    projectTasks ??= await fetchProjectTasks(project.id);
    const resp = await ipc().deleteProject(project.id, {
      deleteWorktreeDir: options.deleteWorktreeDirs,
      deleteLocalBranch: options.deleteLocalBranches,
      deleteRemoteBranch: options.deleteRemoteBranches,
    });
    if (!resp.success) {
      toast.error(resp.error || 'Failed to delete project');
      return false;
    }
    for (const t of projectTasks) forgetDeletedTask(t);
    if (useProjects.getState().activeProjectId === project.id) {
      useProjects.getState().setActiveProject(null);
      useProjects.getState().setActiveTask(null);
    }
    set((s) => {
      const next = { ...s.tasksByProject };
      delete next[project.id];
      return { tasksByProject: next };
    });
    await useProjects.getState().loadProjects();
    return true;
  },
  archiveProject: async (id) => {
    const projectTasks = useProjects.getState().tasksByProject[id] ?? [];
    const resp = await ipc().archiveProject(id);
    if (!resp.success) {
      toast.error(resp.error || 'Failed to archive project');
      return;
    }
    for (const t of projectTasks) releaseTaskTerminals(t.id, false);
    const { activeProjectId, activeTaskId, setActiveProject, setActiveTask } =
      useProjects.getState();
    if (activeTaskId && projectTasks.some((t) => t.id === activeTaskId)) setActiveTask(null);
    await useProjects.getState().loadProjects();
    if (activeProjectId === id) {
      setActiveProject(useProjects.getState().projects[0]?.id ?? null);
    }
  },
  restoreProject: async (id) => {
    const resp = await ipc().restoreProject(id);
    if (!resp.success) {
      toast.error(resp.error || 'Failed to restore project');
      return;
    }
    await useProjects.getState().loadProjects();
  },
  createTask: async (options, projectId) => {
    const targetProjectId = projectId ?? useProjects.getState().activeProjectId;
    if (!targetProjectId) return false;

    set({ isCreatingTask: true });
    try {
      // Main does the work (worktree, row, ports, first prompt, reserve refill,
      // branch comments); what's left here is UI.
      const resp = await ipc().createTask({ ...options, projectId: targetProjectId });
      if (!resp.success || !resp.data) {
        toast.error(resp.error || 'Failed to create task');
        return false;
      }
      const { linkedItems } = options;
      if (linkedItems && linkedItems.length > 0) notifyContextInjected(linkedItems);

      // Reload here as well as on main's `tasks:changed` push: the push's
      // reload may land after the selection below, and the new task must be
      // in the list before it is selected.
      await useProjects.getState().loadTasks(targetProjectId);
      useProjects.getState().setActiveProject(targetProjectId);
      useProjects.getState().setActiveTask(resp.data.task.id);

      if (useSettings.getState().notificationSound === 'peon') playPeonSound('what');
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
  setFavorite: async (taskItem, favorite) => {
    const show = (value: boolean) =>
      set((s) => {
        const list = s.tasksByProject[taskItem.projectId];
        if (!list) return {};
        const next = list.map((t) => (t.id === taskItem.id ? { ...t, favorite: value } : t));
        return { tasksByProject: { ...s.tasksByProject, [taskItem.projectId]: next } };
      });
    show(favorite);
    const saved = await updateTask(taskItem, { favorite }, 'Failed to change the favourite');
    if (!saved) show(!favorite);
  },
}));

// ── Selectors ───────────────────────────────────────────────
export const selectActiveProject = (s: ProjectsState): Project | null =>
  s.projects.find((p) => p.id === s.activeProjectId) ?? null;

/**
 * Whether the project is a git checkout (main keeps `isGitRepo` in step with
 * its `.git`): the one test of whether its tasks get git's views and polling.
 * A project not (yet) loaded counts as git.
 */
export const selectProjectHasGit = (
  s: Pick<ProjectsState, 'projects'>,
  projectId: string | null | undefined,
): boolean => s.projects.find((p) => p.id === projectId)?.isGitRepo ?? true;

type TaskLookupState = Pick<ProjectsState, 'tasksByProject'>;

function findTask(s: TaskLookupState, match: (t: Task) => boolean): Task | undefined {
  for (const tasks of Object.values(s.tasksByProject)) {
    const found = tasks.find(match);
    if (found) return found;
  }
  return undefined;
}

/** The task with this id, in any project (archived included); the stored object: no useShallow. */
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

export const selectActiveProjectTasks = (s: ProjectsState): Task[] =>
  s.activeProjectId ? (s.tasksByProject[s.activeProjectId] ?? []).filter((t) => !t.archivedAt) : [];
