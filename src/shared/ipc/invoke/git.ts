import type {
  BranchInfo,
  CommitDetail,
  CommitGraphData,
  CommitLinks,
  GitIndexRequest,
  GitStatus,
  IpcResponse,
  UpstreamCommits,
} from '../../types';
import type { Direct } from '../contract';

/** Git operations: status and diff, staging, commit (with live hook events), push, branches and the commit graph. */
export interface GitInvoke {
  'git:getStatus': Direct<'gitGetStatus', [cwd: string], IpcResponse<GitStatus>>;
  /** HEAD's unpushed commits and the upstream's tip (what "n ahead" / "m behind" count). */
  'git:getUpstreamCommits': Direct<
    'gitGetUpstreamCommits',
    [cwd: string],
    IpcResponse<UpstreamCommits>
  >;
  'git:index': Direct<'gitIndex', [req: GitIndexRequest], IpcResponse<void>>;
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
  /** Fetches origin first: what New task's branch picker shows. */
  'git:listBranches': Direct<'gitListBranches', [cwd: string], IpcResponse<BranchInfo[]>>;
  /** The branches the repo already knows, no fetch; ahead/behind on the first only (D191). */
  'git:listKnownBranches': Direct<'gitListKnownBranches', [cwd: string], IpcResponse<BranchInfo[]>>;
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
}
