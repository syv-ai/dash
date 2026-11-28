import { TUI_FEATURE_IDS } from '@shared/tuiProtocol';
import { ipc, onSelect, type Unsubscribe } from '@renderer/platform';
import { selectActiveTask, useProjects } from '@renderer/state/projects';

/**
 * Side-car TUI features (ports onboarding today): when a task becomes active
 * (and its project is listed), ask main to start each feature's flow in its
 * drawer. Main owns the state machine and decides: it refuses a dismissed,
 * irrelevant, finished or live one, and two requests for one task spawn
 * once, so the renderer asks once per switch and checks nothing first. An
 * edit to a project or a task does not ask again (race #16).
 */
export function kickWizards(): Unsubscribe {
  return onSelect(
    useProjects,
    (s) => {
      const task = selectActiveTask(s);
      return task && s.projects.some((p) => p.id === task.projectId) ? task.id : null;
    },
    () => {
      const state = useProjects.getState();
      const task = selectActiveTask(state);
      const project = state.projects.find((p) => p.id === task?.projectId);
      if (!task || !project) return;
      for (const featureId of TUI_FEATURE_IDS) {
        void ipc().requestWizard({
          featureId,
          taskId: task.id,
          projectId: project.id,
          taskName: task.name,
          projectName: project.name,
          cwd: task.path,
        });
      }
    },
    { immediate: true },
  );
}
