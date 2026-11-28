import { anyOf, bus, onSelect, shallowEqual, type StoreModule } from '@renderer/platform';
import { useGit } from '@renderer/features/git';
import { selectActiveProject, selectActiveTask, useProjects } from '@renderer/state/projects';
import { useUi } from '@renderer/state/ui';
import { installPrOutcomeTelemetry } from './prOutcomeTelemetry';

/** PR detection for the active task, re-run when the task, its project or its branch changes. */
function detectActivePr(): () => void {
  const off = onSelect(
    anyOf(useProjects, useGit),
    () => {
      const projects = useProjects.getState();
      const task = selectActiveTask(projects);
      const branch = useGit.getState().gitStatus?.branch ?? null;
      return [task?.id, task?.path, selectActiveProject(projects), branch] as const;
    },
    ([, , project, branch], prev) => {
      if (prev) useGit.getState().stopPrDetect();
      useGit.getState().detectPr(project ?? null, selectActiveTask(useProjects.getState()), branch);
    },
    { immediate: true, equals: shallowEqual },
  );
  return () => {
    off();
    useGit.getState().stopPrDetect();
  };
}

/** The review boot module: PR outcome telemetry, the active task's PR
 *  detection, and main's requests to show a task in review mode. The poller
 *  joins it in 9.3. */
export const reviewModule: StoreModule = {
  name: 'review',
  after: ['projects', 'git'],
  init({ add }) {
    add(installPrOutcomeTelemetry());
    add(detectActivePr());
    // The control API's review.open: the task's sidebar enters the mode once it shows.
    add(
      bus.on('app:openPr', ({ taskId, projectId, pr }) => {
        useProjects.getState().selectTask(projectId, taskId);
        useUi.getState().setPrRequest({ taskId, pr });
      }),
    );
  },
};
