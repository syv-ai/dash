import type {
  BranchInfo,
  CommitDetail,
  CommitGraphData,
  CommitLinks,
  GitStatus,
  IpcResponse,
  UpstreamCommits,
} from '../../types';
import type { Direct } from '../contract';

/** Git operations: status and diff, staging, commit (with live hook events), push, branches, the commit graph and the file watcher. */
export interface GitInvoke {
  'git:getStatus': Direct<'gitGetStatus', [cwd: string], IpcResponse<GitStatus>>;
  /** HEAD's unpushed commits and the upstream's tip (what "n ahead" / "m behind" count). */
  'git:getUpstreamCommits': Direct<
    'gitGetUpstreamCommits',
    [cwd: string],
    IpcResponse<UpstreamCommits>
  >;
  'git:stageFiles': Direct<
    'gitStageFiles',
    [args: { cwd: string; filePaths: string[] }],
    IpcResponse<void>
  >;
  'git:stageAll': Direct<'gitStageAll', [cwd: string], IpcResponse<void>>;
  'git:unstageFiles': Direct<
    'gitUnstageFiles',
    [args: { cwd: string; filePaths: string[] }],
    IpcResponse<void>
  >;
  'git:unstageAll': Direct<'gitUnstageAll', [cwd: string], IpcResponse<void>>;
  'git:discardFiles': Direct<
    'gitDiscardFiles',
    [args: { cwd: string; filePaths: string[] }],
    IpcResponse<void>
  >;
  'git:gitignoreAdd': Direct<
    'gitignoreAdd',
    [args: { cwd: string; filePath: string }],
    IpcResponse<void>
  >;
  'git:commit': Direct<
    'gitCommit',
    [args: { cwd: string; message: string; allowEmpty?: boolean }],
    IpcResponse<void>
  >;
  'git:commitStart': Direct<
    'gitCommitStart',
    [args: { cwd: string; message: string; allowEmpty?: boolean }],
    IpcResponse<{ requestId: string }>
  >;
  'git:commitCancel': {
    method: 'gitCommitCancel';
    params: [requestId: string];
    wire: [args: { requestId: string }];
    result: IpcResponse<void>;
  };
  'git:push': Direct<'gitPush', [cwd: string], IpcResponse<void>>;
  'git:remoteBranchExists': Direct<
    'gitRemoteBranchExists',
    [args: { cwd: string; branch: string }],
    IpcResponse<boolean>
  >;
  /** The branch checked out at `cwd`; null on a detached HEAD. */
  'git:currentBranch': Direct<'gitCurrentBranch', [cwd: string], IpcResponse<string | null>>;
  'git:listBranches': Direct<'gitListBranches', [cwd: string], IpcResponse<BranchInfo[]>>;
  'git:getCommitGraph': Direct<
    'gitGetCommitGraph',
    [args: { cwd: string; limit?: number; skip?: number }],
    IpcResponse<CommitGraphData>
  >;
  'git:getCommitDetail': Direct<
    'gitGetCommitDetail',
    [args: { cwd: string; hash: string }],
    IpcResponse<CommitDetail>
  >;
  /** A commit's forge pages: its own once pushed, its author's where known. */
  'git:commitLinks': Direct<
    'gitCommitLinks',
    [args: { cwd: string; hash: string }],
    IpcResponse<CommitLinks>
  >;
  'git:watch': Direct<'gitWatch', [args: { id: string; cwd: string }], IpcResponse<void>>;
  'git:unwatch': Direct<'gitUnwatch', [id: string], IpcResponse<void>>;
}
