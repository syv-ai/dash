import { bus, type StoreModule } from '@renderer/platform';
import { useProjects } from '@renderer/state/projects';
import { useUi } from '@renderer/state/ui';
import { installPrOutcomeTelemetry } from './prOutcomeTelemetry';
import { installPrSync } from './prSync';
import { installSummarySync } from './reviewSession';

/** The review boot module: PR outcome telemetry, the one PR poller with its
 *  refetch rules (`prSync`), the agent's summaries arriving, and main's
 *  requests to show a task in review mode. */
export const reviewModule: StoreModule = {
  name: 'review',
  after: ['projects', 'git'],
  init({ add }) {
    add(installPrOutcomeTelemetry());
    add(installPrSync());
    add(installSummarySync());
    // The control API's review.open: the task's sidebar enters the mode once it shows.
    add(
      bus.on('app:openPr', ({ taskId, projectId, pr }) => {
        useProjects.getState().selectTask(projectId, taskId);
        useUi.getState().setPrRequest({ taskId, pr });
      }),
    );
  },
};
