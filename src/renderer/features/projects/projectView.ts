import { create } from 'zustand';
import { anyOf, onSelect, type StoreModule } from '@renderer/platform';
import { selectActiveTask, useProjects } from '@renderer/state/projects';
import { useUi } from '@renderer/state/ui';

/** The project page's views. */
export type ProjectView = 'tasks' | 'prs' | 'memory';

/** The view the project page shows; it opens on its tasks. */
export const useProjectView = create<{ view: ProjectView }>(() => ({ view: 'tasks' }));

/** The project whose page is on show: the active one, with no task open. */
const shownProjectId = () => {
  const state = useProjects.getState();
  return selectActiveTask(state) ? null : state.activeProjectId;
};

/** The project page's view: back on its tasks once the page is left, and on its memories when asked for them. */
export const projectViewModule: StoreModule = {
  name: 'projectView',
  after: ['projects'],
  init({ add }) {
    add(
      onSelect(
        useProjects,
        () => shownProjectId() === null,
        (left) => {
          if (left) useProjectView.setState({ view: 'tasks' });
        },
      ),
    );
    add(
      onSelect(
        anyOf(useUi, useProjects),
        () => {
          const asked = useUi.getState().memoryRequestProjectId;
          return asked !== null && asked === shownProjectId() ? asked : null;
        },
        (asked) => {
          if (!asked) return;
          useUi.getState().setMemoryRequestProjectId(null);
          useProjectView.setState({ view: 'memory' });
        },
        { immediate: true },
      ),
    );
  },
};
