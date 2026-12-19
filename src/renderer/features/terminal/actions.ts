/** What the drawer's wizard menu asks main. */
import { WIZARDS, type WizardFeatureId } from '@shared/wizards';
import { ipc } from '@renderer/platform';
import { selectTaskById, useProjects } from '@renderer/state/projects';

/** Per wizard, whether it has produced its artifact in `cwd` (ports setup wrote
 *  .dash/ports.json); a failed read counts as not done. */
export async function readWizardsDone(cwd: string): Promise<Record<string, boolean>> {
  const entries = await Promise.all(
    WIZARDS.map(async (w) => {
      const r = await ipc().invoke('wizard:completed', { featureId: w.id, cwd });
      return [w.id, r.success ? Boolean(r.data) : false] as const;
    }),
  );
  return Object.fromEntries(entries);
}

/**
 * Run a wizard on the task. `force`: the user picked it, so it runs again even
 * when dismissed or finished this session. It surfaces as a persistent toast
 * (no drawer tab).
 */
export function launchWizard(taskId: string, featureId: WizardFeatureId, cwd: string): void {
  const state = useProjects.getState();
  const task = selectTaskById(state, taskId);
  if (!task || !state.projects.some((p) => p.id === task.projectId)) return;
  void ipc().invoke('wizard:requestStart', {
    featureId,
    taskId,
    projectId: task.projectId,
    cwd,
    force: true,
  });
}
