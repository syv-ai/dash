import { create } from 'zustand';
import type { WorktreeMigrationProject } from '@shared/types';
import { allTasksLoaded, useProjects } from '@renderer/state/projects';
import {
  createGeneration,
  ipc,
  storage,
  type StorageKey,
  type StoreModule,
} from '@renderer/platform';

/** "Don't ask again"; the plan is re-offered every launch otherwise. */
export const WORKTREE_MIGRATION_DISMISSED: StorageKey<boolean> = {
  name: 'dash.worktreeMigration.dismissed',
  decode: (raw) => raw === '1',
  encode: (dismissed) => (dismissed ? '1' : '0'),
};

export function setWorktreeMigrationDismissed(): void {
  storage.set(WORKTREE_MIGRATION_DISMISSED, true);
}

/** The pre-0.16 worktrees main offers to move, while the offer shows. */
export const useWorktreeMigration = create<{
  plan: WorktreeMigrationProject[] | null;
  close: () => void;
}>((set) => ({ plan: null, close: () => set({ plan: null }) }));

/**
 * One-time offer to move pre-0.16 worktrees (`<parent>/worktrees/`) under
 * each project's `.claude/worktrees/`: asked once per launch, after every
 * project's tasks are loaded, unless the person ticked "Don't ask again".
 */
export const worktreeMigrationModule: StoreModule = {
  name: 'worktreeMigration',
  after: ['projects'],
  init({ add }) {
    // A plan that lands after teardown shows nothing.
    const flight = createGeneration();
    add(() => flight.end());
    let asked = false;
    const ask = () => {
      const { projects, tasksByProject } = useProjects.getState();
      if (asked || projects.length === 0 || !allTasksLoaded(projects.length, tasksByProject))
        return;
      asked = true;
      off();
      if (storage.get(WORKTREE_MIGRATION_DISMISSED)) return;
      const token = flight.begin();
      void ipc()
        .worktreeMigrationPlan()
        .then((resp) => {
          if (!token.current) return;
          if (resp.success && resp.data && resp.data.length > 0) {
            useWorktreeMigration.setState({ plan: resp.data });
          }
        });
    };
    const off = useProjects.subscribe(ask);
    add(off);
    ask();
  },
};
