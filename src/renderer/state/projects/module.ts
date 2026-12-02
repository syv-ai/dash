import {
  bus,
  devMemoryEvent,
  devMemoryProbe,
  ipc,
  onSelect,
  shallowEqual,
  storage,
  type StoreModule,
} from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';
import {
  ACTIVE_PROJECT_ID,
  ACTIVE_TASK_ID,
  selectActiveProject,
  selectTaskById,
  useProjects,
} from './projectsStore';
import { prunedRotationOrder, shouldDeselectActiveTask, withoutUnseen } from './taskRules';

/**
 * Each listed project's tasks, loaded when it joins the list, and again on a
 * later list change while it has none (its first load failed); a rename or
 * reorder loads none.
 */
function loadTasksOfNewProjects(): () => void {
  return onSelect(
    useProjects,
    (s) => s.projects.map((p) => p.id),
    (ids, prev) => {
      const known = new Set(prev ?? []);
      const { tasksByProject, loadTasks } = useProjects.getState();
      for (const id of ids) if (!known.has(id) || !tasksByProject[id]) void loadTasks(id);
    },
    { immediate: true, equals: shallowEqual },
  );
}

/** Opening a task clears its unseen mark. */
function clearUnseenOnSelect(): () => void {
  return onSelect(
    useProjects,
    (s) => s.activeTaskId,
    (id) => {
      if (id) useSettings.getState().setUnseenTaskIds((prev) => withoutUnseen(prev, id));
    },
    { immediate: true },
  );
}

/** Ctrl+Tab's stored order forgets tasks that no longer exist. */
function pruneRotationOrder(): () => void {
  return onSelect(
    useProjects,
    (s) => s.tasksByProject,
    (tasksByProject) => {
      const settings = useSettings.getState();
      const pruned = prunedRotationOrder(tasksByProject, settings.rotationOrder);
      if (pruned) settings.setRotationOrder(pruned);
    },
  );
}

/** The dev memory log's view: each task switch, and how many tasks the lists hold. */
function reportToMemoryLog(): () => void {
  const switches = onSelect(
    useProjects,
    (s) => s.activeTaskId,
    (taskId) => devMemoryEvent('task.selected', { taskId: taskId ?? '' }),
  );
  const probe = devMemoryProbe('tasks', () => {
    const { projects, tasksByProject } = useProjects.getState();
    let tasks = 0;
    for (const list of Object.values(tasksByProject)) tasks += list.length;
    return { projects: projects.length, count: tasks };
  });
  return () => {
    switches();
    probe();
  };
}

/** A selected task that was deleted or archived is deselected, once every project has loaded. */
function deselectVanishedTask(): () => void {
  return onSelect(
    useProjects,
    (s) => [s.tasksByProject, s.activeTaskId, s.projects.length] as const,
    ([tasksByProject, activeTaskId, projectCount]) => {
      const find = (id: string) => selectTaskById({ tasksByProject }, id);
      if (shouldDeselectActiveTask(activeTaskId, projectCount, tasksByProject, find)) {
        useProjects.getState().setActiveTask(null);
      }
    },
    { immediate: true, equals: shallowEqual },
  );
}

/**
 * The active project's ADO config and branches, so the task dialog opens at
 * its final layout. The refs the repo already knows: a switch never fetches, as a
 * fetch on every switch cost a network round and ~25 git spawns; the dialog fetches
 * its own when it opens.
 */
function prefetchForActiveProject(): () => void {
  return onSelect(
    useProjects,
    (s) => {
      const project = selectActiveProject(s);
      return [project?.id, project?.path, project?.isGitRepo ?? false] as const;
    },
    ([id, path, isGit]) => {
      if (!id) return;
      void useProjects.getState().checkAdo(id);
      if (!isGit || !path) return;
      void ipc()
        .gitListKnownBranches(path)
        .then((r) => {
          if (r.success && r.data) useProjects.getState().setBranchesForProject(id, r.data);
        });
    },
    { immediate: true, equals: shallowEqual },
  );
}

/** The project list and every listed project's tasks and token totals: the stored
 *  selection, main's pushes and the rules that follow the lists. */
export const projectsModule: StoreModule = {
  name: 'projects',
  after: ['settings'],
  init({ add }) {
    useProjects.setState({
      activeProjectId: storage.get(ACTIVE_PROJECT_ID),
      activeTaskId: storage.get(ACTIVE_TASK_ID),
    });

    // Main changed a project's tasks (possibly through the control API).
    // Archived projects keep no task list.
    add(
      bus.on('tasks:changed', ({ projectId }) => {
        const { projects, loadTasks } = useProjects.getState();
        if (projects.some((p) => p.id === projectId)) void loadTasks(projectId);
      }),
    );
    // A task's tokens were recounted: its totals, leaving its Task alone.
    add(bus.on('tokenStats:updated', (update) => useProjects.getState().applyTokenStats(update)));
    // The control API added a project; the active one stays.
    add(bus.on('projects:changed', () => void useProjects.getState().loadProjects()));
    // A notification click, or the control API's tasks.open: the task may live in another project.
    add(
      bus.on('app:focusTask', ({ taskId, projectId }) => {
        const { setActiveProject, setActiveTask } = useProjects.getState();
        if (projectId) setActiveProject(projectId);
        setActiveTask(taskId);
      }),
    );
    // The ports TUI's migrate flow made a worktree task: show it, in the
    // payload's project (the person may have switched meanwhile).
    add(
      bus.on('ports:tui:migrated', ({ toTaskId, projectId }) => {
        void (async () => {
          const store = useProjects.getState();
          await store.loadTasks(projectId);
          store.setActiveProject(projectId);
          store.setActiveTask(toTaskId);
        })();
      }),
    );

    add(loadTasksOfNewProjects());
    add(clearUnseenOnSelect());
    add(pruneRotationOrder());
    add(deselectVanishedTask());
    add(prefetchForActiveProject());
    if (import.meta.env.DEV) add(reportToMemoryLog());

    void useProjects.getState().loadProjects();
    // Warmed once so the task dialog reads it at once.
    void useProjects.getState().checkGh();
  },
};
