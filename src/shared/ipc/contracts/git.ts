import { z } from 'zod';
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
import { invoke, returns, type DomainContract } from './define';
import { shaSchema } from './schemas';

const cwd = z.string();

const indexRequestSchema = z.object({
  cwd,
  op: z.enum(['stage', 'unstage']),
  paths: z.union([z.array(z.string()), z.literal('all')]),
}) satisfies z.ZodType<GitIndexRequest>;

const commitSchema = z.object({ cwd, hash: shaSchema });

/** Git operations: detection and init, status and diff, staging, commit (with live hook events), push, branches and the commit graph. */
export const gitContract = {
  'git:detect': invoke(
    [z.string()],
    returns<{ isGitRepo: boolean; remote: string | null; branch: string | null }>(),
  ),
  'git:init': invoke([z.string()]),
  'git:getStatus': invoke([cwd], returns<GitStatus>()),
  /** HEAD's unpushed commits and the upstream's tip (what "n ahead" / "m behind" count). */
  'git:getUpstreamCommits': invoke([cwd], returns<UpstreamCommits>()),
  'git:index': invoke([indexRequestSchema]),
  /** Discards tracked changes and unlinks untracked files. */
  'git:discardFiles': invoke([z.object({ cwd, filePaths: z.array(z.string()) })]),
  /** Appends a path to the repo's .gitignore, creating the file if missing. */
  'git:gitignoreAdd': invoke([z.object({ cwd, filePath: z.string() })]),
  /** Starts a streamed commit: its hook events arrive on `git:commitEvent` keyed by
   *  `requestId`, the last one `type: 'close'`. */
  'git:commitStart': invoke(
    [z.object({ cwd, message: z.string(), allowEmpty: z.boolean().optional() })],
    returns<{ requestId: string }>(),
  ),
  /** Ends an in-flight streamed commit's git process tree. */
  'git:commitCancel': invoke([z.string()]),
  'git:push': invoke([cwd]),
  'git:remoteBranchExists': invoke([z.object({ cwd, branch: z.string() })], returns<boolean>()),
  /** The branch checked out at `cwd`; null on a detached HEAD. */
  'git:currentBranch': invoke([cwd], returns<string | null>()),
  /** Fetches origin first: what New task's branch picker shows. */
  'git:listBranches': invoke([cwd], returns<BranchInfo[]>()),
  /** The branches the repo already knows, no fetch, and the project's default; ahead/behind on the default only, so a project switch spawns no fetch. */
  'git:listKnownBranches': invoke([cwd], returns<KnownBranches>()),
  'git:getCommitGraph': invoke(
    [z.object({ cwd, limit: z.number().optional(), skip: z.number().optional() })],
    returns<CommitGraphData>(),
  ),
  'git:getCommitDetail': invoke([commitSchema], returns<CommitDetail>()),
  /** A commit's forge pages: its own once pushed, its author's where known. */
  'git:commitLinks': invoke([commitSchema], returns<CommitLinks>()),
} satisfies DomainContract<'git'>;
