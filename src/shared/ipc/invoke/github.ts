import type { GithubIssue, IpcResponse } from '../../types';
import type { Invoke } from '../contract';

/** GitHub issue search and linking (via the `gh` CLI). PRs go through prReview. */
export interface GithubInvoke {
  'github:check-available': Invoke<'githubCheckAvailable', [], IpcResponse<boolean>>;
  'github:search-issues': Invoke<
    'githubSearchIssues',
    [cwd: string, query: string],
    IpcResponse<GithubIssue[]>
  >;
}
