import {
  bus,
  devMemoryEvent,
  devMemoryProbe,
  onSelect,
  shallowEqual,
  storage,
  type StoreModule,
} from '@renderer/platform';
import { isOrchestratorProject, isOrchestratorTask } from '@shared/orchestrator';
import { useSettings } from '@renderer/state/settings';
import {
  ACTIVE_PROJECT_ID,
  ACTIVE_TASK_ID,
  selectActiveProject,
  selectTaskById,
  useProjects,
} from './projectsStore';
import { adoConfigured, ghLogin, knownBranches } from './resources';
import { prunedRotationOrder, shouldDeselectActiveTask, withoutTask } from './taskRules';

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
      if (id) useSettings.getState().setUnseenTaskIds((prev) => withoutTask(prev, id));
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
    (s) => [s.tasksByProject, s.activeTaskId, s.projects, s.orchestrator] as const,
    ([tasksByProject, activeTaskId, projects, orchestrator]) => {
      const find = (id: string) => selectTaskById({ tasksByProject, orchestrator }, id);
      if (shouldDeselectActiveTask(activeTaskId, projects, tasksByProject, find)) {
        useProjects.getState().setActiveTask(null);
      }
    },
    { immediate: true, equals: shallowEqual },
  );
}

/**
 * The orchestrator's project has nothing to show but its task: when the task
 * is deselected (put to sleep, or its setting turned off), the first listed
 * project is shown instead of an overview of none.
 */
function leaveOrchestratorProject(): () => void {
  return onSelect(
    useProjects,
    (s) => s.activeTaskId,
    (taskId, prev) => {
      if (taskId || !prev || !isOrchestratorTask(prev)) return;
      const { activeProjectId, projects, setActiveProject } = useProjects.getState();
      if (activeProjectId && isOrchestratorProject(activeProjectId))
        setActiveProject(projects[0]?.id ?? null);
    },
  );
}

/**
 * The active project's ADO config and branches, read again on each switch, so
 * the task dialog opens at its final layout. The refs the repo already knows:
 * a switch never fetches, as a fetch on every switch cost a network round and
 * ~25 git spawns; the dialog fetches its own when it opens.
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
      void adoConfigured.refresh(id);
      if (isGit && path) void knownBranches.refresh(path);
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
    // Archived projects keep no task list; the orchestrator's is no list.
    add(
      bus.on('task:changed', ({ projectId }) => {
        const { projects, loadTasks, loadOrchestrator } = useProjects.getState();
        if (isOrchestratorProject(projectId)) void loadOrchestrator();
        else if (projects.some((p) => p.id === projectId)) void loadTasks(projectId);
      }),
    );
    // Its setting decides whether the orchestrator is there at all.
    add(
      onSelect(
        useSettings,
        (s) => s.orchestratorEnabled,
        () => void useProjects.getState().loadOrchestrator(),
      ),
    );
    // A task's tokens were recounted: its totals, leaving its Task alone.
    add(bus.on('tokenStats:totals', (update) => useProjects.getState().applyTokenStats(update)));
    // The control API added a project; the active one stays.
    add(bus.on('project:changed', () => void useProjects.getState().loadProjects()));
    // A notification click, or the control API's tasks.open: the task may live in another project.
    add(
      bus.on('app:focusTask', ({ taskId, projectId }) => {
        const s = useProjects.getState();
        const owner = projectId ?? selectTaskById(s, taskId)?.projectId;
        if (owner) s.selectTask(owner, taskId);
      }),
    );
    // The ports setup wizard moved to a worktree task: show it, in the
    // payload's project (the person may have switched meanwhile).
    add(
      bus.on('wizard:migrated', ({ toTaskId, projectId }) => {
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
    add(leaveOrchestratorProject());
    add(prefetchForActiveProject());
    if (import.meta.env.DEV) add(reportToMemoryLog());

    void useProjects.getState().loadProjects();
    // Warmed once so the task dialog reads it at once.
    void ghLogin.ensure('app');
  },
};
