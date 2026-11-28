import type { GithubIssue, IpcResponse } from '../../types';
import type { Direct } from '../contract';

/** GitHub issue search and linking (via the `gh` CLI). PRs go through prReview. */
export interface GithubInvoke {
  'github:check-available': Direct<'githubCheckAvailable', [], IpcResponse<boolean>>;
  'github:search-issues': {
    method: 'githubSearchIssues';
    params: [cwd: string, query: string];
    wire: [args: { cwd: string; query: string }];
    result: IpcResponse<GithubIssue[]>;
  };
}
