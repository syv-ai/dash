import { create } from 'zustand';
import type { WorktreeMigrationProject } from '@shared/types';
import { allTasksLoaded, useProjects } from '@renderer/state/projects';
import { ipc, type StoreModule } from '@renderer/platform';

/** localStorage flag for "Don't ask again"; the plan is re-offered every launch otherwise. */
export const WORKTREE_MIGRATION_DISMISSED_KEY = 'dash.worktreeMigration.dismissed';

export function isWorktreeMigrationDismissed(): boolean {
  try {
    return window.localStorage.getItem(WORKTREE_MIGRATION_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function setWorktreeMigrationDismissed(): void {
  try {
    window.localStorage.setItem(WORKTREE_MIGRATION_DISMISSED_KEY, '1');
  } catch {
    // localStorage unavailable — the dialog simply shows again next launch.
  }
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
    let asked = false;
    const ask = () => {
      const { projects, tasksByProject } = useProjects.getState();
      if (asked || projects.length === 0 || !allTasksLoaded(projects.length, tasksByProject))
        return;
      asked = true;
      off();
      if (isWorktreeMigrationDismissed()) return;
      void ipc()
        .worktreeMigrationPlan()
        .then((resp) => {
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
