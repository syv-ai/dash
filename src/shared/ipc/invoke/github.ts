import type { GithubIssue } from '../../github';
import type { IpcResponse } from '../../ipcResponse';
import type { Invoke } from '../contract';

/** GitHub issue search and linking (via the `gh` CLI). PRs go through prReview. */
export interface GithubInvoke {
  'github:checkAvailable': Invoke<'githubCheckAvailable', [], IpcResponse<boolean>>;
  'github:searchIssues': Invoke<
    'githubSearchIssues',
    [cwd: string, query: string],
    IpcResponse<GithubIssue[]>
  >;
}
