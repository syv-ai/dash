import { bus, ipc, onSelect, shallowEqual, storage, type StoreModule } from '@renderer/platform';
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

/** The active project's ADO config and branches, so the task dialog opens at its final layout. */
function prefetchForActiveProject(): () => void {
  return onSelect(
    useProjects,
    (s) => {
      const project = selectActiveProject(s);
      return [project?.id, project?.path, project?.isGitRepo ?? false] as const;
    },
    ([id, path, isGit]) => {
      if (!id) return;
      void ipc()
        .adoCheckConfigured(id)
        .then((r) => {
          if (r.success) useProjects.getState().setAdoConfigured(id, !!r.data);
        });
      if (!isGit || !path) return;
      void ipc()
        .gitListBranches(path)
        .then((r) => {
          if (r.success && r.data) useProjects.getState().setBranchesForProject(id, r.data);
        });
    },
    { immediate: true, equals: shallowEqual },
  );
}

/**
 * The project list and every listed project's tasks: the stored selection,
 * the first loads, main's pushes (a project or a task list changed, a task
 * to focus, a ports migration's new task) and the rules that follow the
 * lists (unseen marks, the rotation order, a vanished selection).
 */
export const projectsModule: StoreModule = {
  name: 'projects',
  after: ['runtime'],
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

    void useProjects.getState().loadProjects();
    // `gh auth status` spawns a process: warm it once so the task dialog reads it at once.
    void ipc()
      .githubCheckAvailable()
      .then((r) => {
        if (r.success) useProjects.getState().setGhAvailable(!!r.data);
      });
  },
};
