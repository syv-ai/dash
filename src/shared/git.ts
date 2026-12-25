export interface BranchInfo {
  name: string; // "main", "develop"
  ref: string; // "origin/main", "origin/develop"
  shortHash: string; // "a1b2c3d"
  relativeDate: string; // "2 days ago"
  // Present iff the branch tracks a remote and we successfully measured.
  // Both fields move together — never one without the other.
  upstream?: { ahead: number; behind: number };
  // True when the primary repo or any worktree has this branch: checked out, or in
  // a rebase or bisect that comes back to it. Git refuses a second worktree on it,
  // but for one a `rebase --update-refs` moves, which would change under that
  // worktree; the New Task modal steers worktree-existing away from them all.
  checkedOut?: boolean;
  // The worktree holding it (the project path itself for the primary checkout),
  // so the modal can say *who* has the branch instead of a bare "in use".
  checkedOutPath?: string;
}

export type FileChangeStatus =
  | 'modified'
  | 'added'
  | 'deleted'
  | 'renamed'
  | 'untracked'
  | 'conflicted'
  // Gitignored — only surfaced in the diff-editor tree when the user opts in via
  // the "show ignored" toggle. Never produced by `git status`; synthesized for
  // display. Not counted as a "changed" file.
  | 'ignored';

export interface FileChange {
  path: string;
  status: FileChangeStatus;
  staged: boolean;
  additions: number;
  deletions: number;
  oldPath?: string; // For renames
}

export interface GitStatus {
  branch: string | null;
  /** HEAD's commit, detached or not; null before the first commit. */
  headSha: string | null;
  hasUpstream: boolean;
  /** The branch the checkout tracks, when its remote-tracking ref exists
   *  (the branch is on the remote as far as the last fetch knows). */
  upstream: GitUpstream | null;
  ahead: number;
  behind: number;
  files: FileChange[];
}

/** A commit's pages on its forge; null where there is none (not pushed, an
 *  author the forge doesn't know, a host Dash can't link to). */
export interface CommitLinks {
  commitUrl: string | null;
  authorUrl: string | null;
}

/** Which commits the checkout and its upstream don't share. */
export interface UpstreamCommits {
  /** HEAD's commits the upstream lacks, newest first. */
  unpushed: string[];
  /** The upstream's tip; null without an upstream. */
  upstreamHead: string | null;
}

/**
 * What `git:index` does to the index. Discard is left out on purpose: it deletes
 * working-tree changes, so it stays its own `git:discardFiles` with an explicit
 * file list, never one schema slip from discard-everything.
 */
export type GitIndexOp = 'stage' | 'unstage';

/** `paths: 'all'` is every change (`git add -A` / `git reset HEAD`); an empty list is no file. */
export interface GitIndexRequest {
  cwd: string;
  op: GitIndexOp;
  paths: string[] | 'all';
}

/** A tracked remote branch: `origin` + `feat/x` (shown as `origin/feat/x`). */
export interface GitUpstream {
  remote: string;
  branch: string;
}

export interface CommitRef {
  name: string;
  type: 'local' | 'remote' | 'tag' | 'head';
}

export interface CommitNode {
  hash: string;
  shortHash: string;
  parents: string[];
  authorName: string;
  authorDate: number;
  subject: string;
  refs: CommitRef[];
}

export interface GraphConnection {
  fromColumn: number;
  toColumn: number;
  fromRow: number;
  toRow: number;
  color: number;
  type: 'straight' | 'merge-in' | 'merge-out';
}

export interface GraphCommit {
  commit: CommitNode;
  lane: number;
  laneColor: number;
  connections: GraphConnection[];
}

export interface CommitGraphData {
  commits: GraphCommit[];
  totalCount: number;
  maxLanes: number;
}

export interface CommitDetail {
  commit: CommitNode;
  body: string;
  stats: { additions: number; deletions: number; filesChanged: number };
}

/** A pre-commit hook's verdict, as pre-commit and prek print it. */
export type HookStatus = 'Passed' | 'Failed' | 'Skipped';

/** What a streamed commit reports about its hooks, as main parses git's output. */
export type HookEvent =
  | { type: 'hookResult'; name: string; status: HookStatus }
  | {
      type: 'hookMeta';
      key: 'id' | 'exit' | 'duration' | 'modified';
      value: string | number | true;
    }
  | { type: 'hookDiagnostic'; text: string }
  | { type: 'rawOutput'; text: string };

/** How a streamed commit ended. */
export interface CommitClose {
  exitCode: number | null;
  signal: string | null;
  /** Dash cancelled it. Not read off `signal`: on Windows a tree kill ends git with exit 1. */
  cancelled: boolean;
  /** The commit is in the log, however git ended: one stopped in its post-commit hook had made it.
   *  Null when HEAD couldn't be read. */
  committed: boolean | null;
  /** With no commit made: the files staged whole at the start that the run left with
   *  unstaged changes. One the person had staged in part is none: staging it takes what they left out. */
  hookFixes: string[];
}

/** What a streamed commit reports: each pre-commit hook as it runs, then the close. */
export type CommitStreamEvent = HookEvent | ({ type: 'close' } & CommitClose);

/**
 * The branch a project's work starts from and merges back into: its configured
 * `baseRef`, else origin's HEAD branch, else the checked-out one (main's
 * `projectDefaultBranch`). `ref` is what git starts a branch from
 * (`origin/main`), `name` the bare branch (`main`).
 */
export interface ProjectDefaultBranch {
  name: string;
  ref: string;
}

/** The branches a checkout already knows, and the project's default among them. */
export interface KnownBranches {
  branches: BranchInfo[];
  defaultBranch: ProjectDefaultBranch | null;
}
