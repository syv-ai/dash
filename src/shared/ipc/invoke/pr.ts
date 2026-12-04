import type { IpcResponse } from '../../ipcResponse';
import type { PrDetails, PullRequest, PullRequestInfo, RelevantPr } from '../../pr';
import type { Invoke } from '../contract';

/** A project's PRs on its forge (GitHub or Azure DevOps): listing them, and starting or fixing a task on one. */
export interface PrInvoke {
  /** The PRs from the branch checked out at `cwd`, newest first, current ones flagged; none on the project's default branch. */
  'pr:forCheckout': Invoke<
    'prForCheckout',
    [args: { projectId: string; cwd: string }],
    IpcResponse<PullRequestInfo[]>
  >;
  /** The repo's open PRs, newest first, to start a task on. */
  'pr:listOpen': Invoke<
    'prListOpen',
    [args: { projectId: string; cwd: string }],
    IpcResponse<PullRequest[]>
  >;
  /** Fetch PR `number`'s head into a local branch for a worktree. */
  'pr:prepareBranch': Invoke<
    'prPrepareBranch',
    [args: { projectId: string; cwd: string; number: number; headRefName: string }],
    IpcResponse<{ branch: string; checkedOut: boolean }>
  >;
  /**
   * "Fix CI": write PR `number`'s failed checks to a Markdown file in the
   * checkout at `cwd`; the prompt pointing at it, or null when none failed.
   */
  'pr:writeCiReport': Invoke<
    'prWriteCiReport',
    [args: { projectId: string; cwd: string; number: number; url: string; headSha?: string }],
    IpcResponse<{ prompt: string; file: string } | null>
  >;
  /** All the project's open PRs, newest first, with where you stand on each
   *  and the issues each closes; null on a forge Dash has no provider for. */
  'pr:listProject': Invoke<
    'prListProject',
    [args: { projectId: string }],
    IpcResponse<RelevantPr[] | null>
  >;
  /** PR `number` of the project as its forge tells it, with no git call:
   *  its review without the git-derived fields (see `PrDetails`). */
  'pr:details': Invoke<
    'prDetails',
    [args: { projectId: string; number: number }],
    IpcResponse<PrDetails>
  >;
}
