import type {
  BranchInfo,
  CommitDetail,
  CommitGraphData,
  CommitLinks,
  GitIndexRequest,
  GitStatus,
  KnownBranches,
  UpstreamCommits,
} from '../../git';
import type { IpcResponse } from '../../ipcResponse';
import type { Invoke } from '../contract';

/** Git operations: detection and init, status and diff, staging, commit (with live hook events), push, branches and the commit graph. */
export interface GitInvoke {
  'git:detect': Invoke<
    'detectGit',
    [folderPath: string],
    IpcResponse<{ isGitRepo: boolean; remote: string | null; branch: string | null }>
  >;
  'git:init': Invoke<'gitInit', [folderPath: string], IpcResponse>;
  'git:getStatus': Invoke<'gitGetStatus', [cwd: string], IpcResponse<GitStatus>>;
  /** HEAD's unpushed commits and the upstream's tip (what "n ahead" / "m behind" count). */
  'git:getUpstreamCommits': Invoke<
    'gitGetUpstreamCommits',
    [cwd: string],
    IpcResponse<UpstreamCommits>
  >;
  'git:index': Invoke<'gitIndex', [req: GitIndexRequest], IpcResponse<void>>;
  'git:discardFiles': Invoke<
    'gitDiscardFiles',
    [args: { cwd: string; filePaths: string[] }],
    IpcResponse<void>
  >;
  'git:gitignoreAdd': Invoke<
    'gitignoreAdd',
    [args: { cwd: string; filePath: string }],
    IpcResponse<void>
  >;
  'git:commitStart': Invoke<
    'gitCommitStart',
    [args: { cwd: string; message: string; allowEmpty?: boolean }],
    IpcResponse<{ requestId: string }>
  >;
  'git:commitCancel': Invoke<'gitCommitCancel', [requestId: string], IpcResponse<void>>;
  'git:push': Invoke<'gitPush', [cwd: string], IpcResponse<void>>;
  'git:remoteBranchExists': Invoke<
    'gitRemoteBranchExists',
    [args: { cwd: string; branch: string }],
    IpcResponse<boolean>
  >;
  /** The branch checked out at `cwd`; null on a detached HEAD. */
  'git:currentBranch': Invoke<'gitCurrentBranch', [cwd: string], IpcResponse<string | null>>;
  /** Fetches origin first: what New task's branch picker shows. */
  'git:listBranches': Invoke<'gitListBranches', [cwd: string], IpcResponse<BranchInfo[]>>;
  /** The branches the repo already knows, no fetch, and the project's default; ahead/behind on the default only, so a project switch spawns no fetch. */
  'git:listKnownBranches': Invoke<
    'gitListKnownBranches',
    [cwd: string],
    IpcResponse<KnownBranches>
  >;
  'git:getCommitGraph': Invoke<
    'gitGetCommitGraph',
    [args: { cwd: string; limit?: number; skip?: number }],
    IpcResponse<CommitGraphData>
  >;
  'git:getCommitDetail': Invoke<
    'gitGetCommitDetail',
    [args: { cwd: string; hash: string }],
    IpcResponse<CommitDetail>
  >;
  /** A commit's forge pages: its own once pushed, its author's where known. */
  'git:commitLinks': Invoke<
    'gitCommitLinks',
    [args: { cwd: string; hash: string }],
    IpcResponse<CommitLinks>
  >;
}
