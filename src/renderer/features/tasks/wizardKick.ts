import { WIZARD_FEATURE_IDS } from '@shared/wizardProtocol';
import { ipc, onSelect, type Unsubscribe } from '@renderer/platform';
import { selectActiveTask, useProjects } from '@renderer/state/projects';

/**
 * Wizards (ports onboarding): when a task becomes active, ask
 * main to start each feature's flow. Main owns the state machine and refuses
 * what shouldn't run, so the renderer asks once per switch and checks nothing. An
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
      for (const featureId of WIZARD_FEATURE_IDS) {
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
