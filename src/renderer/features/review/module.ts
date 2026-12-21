import { bus, type StoreModule } from '@renderer/platform';
import { useProjects } from '@renderer/state/projects';
import { useUi } from '@renderer/state/ui';
import { commands } from '@renderer/state/keyboard';
import { reviewCommands } from './commands';
import { installPrOutcomeTelemetry } from './prOutcomeTelemetry';
import { installPrSync } from './prSync';
import { installPrForgeLists } from './prStore';
import { installSummarySync } from './reviewSession';

/** The review boot module: PR outcome telemetry, the one PR poller with its
 *  refetch rules (`prSync`), the PR lists kept in step with the forge connection, the agent's summaries arriving, main's
 *  requests to show a task in review mode, and review mode's commands. */
export const reviewModule: StoreModule = {
  name: 'review',
  after: ['projects', 'git', 'keyboard'],
  init({ add }) {
    add(commands.register(reviewCommands));
    add(installPrOutcomeTelemetry());
    add(installPrSync());
    add(installPrForgeLists());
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
