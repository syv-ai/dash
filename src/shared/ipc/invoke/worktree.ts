import type { IpcResponse, WorktreeMigrationProject, WorktreeMigrationResult } from '../../types';
import type { Direct } from '../contract';

/** Moving pre-0.16 worktrees to the current layout (a task's own worktree goes through task IPC). */
export interface WorktreeInvoke {
  /** Tasks whose worktree still sits at the pre-0.16 `<parent>/worktrees/` location. */
  'worktree:migrationPlan': Direct<
    'worktreeMigrationPlan',
    [],
    IpcResponse<WorktreeMigrationProject[]>
  >;
  /** `git worktree move` every legacy task of one project under `<repo>/.claude/worktrees/`. */
  'worktree:migrate': Direct<
    'worktreeMigrate',
    [
      args: {
        projectId: string;
        /** Delete tasks whose legacy directory is no longer a git worktree. */ removeStale?: boolean;
      },
    ],
    IpcResponse<WorktreeMigrationResult>
  >;
}
