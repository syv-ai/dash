import * as path from 'path';
import * as fs from 'fs';
import * as crypto from 'crypto';
import { removeTreeOnceFree } from '@main/utils/removeTree';
import { samePath } from '@main/utils/samePath';
import { toastRenderer } from '@main/utils/toast';
import { caught } from '@shared/caught';
import { branchSlug, slugify } from '@shared/slug';
import { githubCliHost } from '@shared/urls';
import {
  getGithubCliStatus,
  githubCliFailure,
  GithubLinkUnsureError,
  GithubNoLinkError,
  GithubNoPushError,
  linkGithubBranch,
} from '@main/services/forge';
import { projectDefaultBranch } from '@main/services/projects';
import {
  branchLocation,
  ensureGitExcluded,
  getGitUpstream,
  getOriginUrl,
  GIT_LOCAL_TIMEOUT_MS,
  GIT_PUSH_TIMEOUT_MS,
  gitStderr,
  listWorktrees,
  RemoteError,
  runGit,
  worktreesHolding,
  WORKTREES_EXCLUDE_ENTRY,
  wrapGitError,
} from '@main/services/git';
import { FolderKeptError, whyKept } from './folderKept';

interface WorktreeInfo {
  id: string;
  name: string;
  branch: string;
  path: string;
  projectId: string;
  status: 'active' | 'error';
  createdAt: string;
}

export interface RemoveWorktreeOptions {
  deleteWorktreeDir?: boolean;
  deleteLocalBranch?: boolean;
  deleteRemoteBranch?: boolean;
}

/** A checkout of the whole tree (`worktree add`) or its removal. */
const CHECKOUT_MS = 5 * 60_000;

const PRESERVE_PATTERNS = [
  '.env',
  '.env.keys',
  '.env.local',
  '.env.*.local',
  '.envrc',
  'docker-compose.override.yml',
];

/** Branches a task's delete never removes from the remote. */
const PROTECTED_BRANCHES = ['main', 'master', 'develop', 'dev'];

/**
 * The origin branch that is `branch`'s own pushed work, with its tip as last
 * seen: only when `branch` tracks origin's same-named branch (`push -u`) and
 * isn't a shared one. Null for no upstream (a fork PR's task, a PR ref fetched
 * under origin's name: someone else's branch) or another branch's.
 */
export async function ownPushedBranch(
  cwd: string,
  branch: string,
): Promise<{ ref: string; sha: string } | null> {
  if (PROTECTED_BRANCHES.includes(branch)) return null;
  const upstream = await getGitUpstream(cwd, branch);
  if (upstream?.remote !== 'origin' || upstream.branch !== branch) return null;
  try {
    const sha = await runGit(
      cwd,
      ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}^{commit}`],
      GIT_LOCAL_TIMEOUT_MS,
    );
    return { ref: `refs/heads/${branch}`, sha: sha.trim() };
  } catch (err) {
    caught('worktree.pushedBranch', err);
    return null;
  }
}

/** Delete `own` from origin while it is still where the task last saw it:
 *  the lease refuses once anyone has moved it. */
export async function deleteOwnPushedBranch(
  cwd: string,
  { ref, sha }: { ref: string; sha: string },
): Promise<void> {
  await runGit(
    cwd,
    ['push', `--force-with-lease=${ref}:${sha}`, 'origin', '--delete', ref],
    GIT_PUSH_TIMEOUT_MS,
  );
}

class WorktreeService {
  /** Create a git worktree for a task. */
  async createWorktree(
    projectPath: string,
    taskName: string,
    options: { baseRef?: string; projectId: string },
  ): Promise<WorktreeInfo> {
    // The branch keeps the name's slashes (`feature/foo-1nfe`); the folder is flat.
    const slug = slugify(taskName);
    const hash = shortHash();
    const branchName = `${branchSlug(taskName)}-${hash}`;

    const baseRef = await this.resolveBaseRef(projectPath, options.baseRef);
    const worktreesDir = await this.ensureWorktreesDir(projectPath);

    const worktreePath = path.join(worktreesDir, `${slug}-${hash}`);

    // Refused up front, so a failed add below never deletes a branch or folder it didn't make.
    if ((await branchLocation(projectPath, branchName)) === 'local') {
      throw new Error(`Branch '${branchName}' already exists`);
    }
    if (fs.existsSync(worktreePath)) throw new Error(`'${worktreePath}' already exists`);
    try {
      await runGit(
        projectPath,
        ['worktree', 'add', '-b', branchName, worktreePath, baseRef],
        CHECKOUT_MS,
      );
    } catch (error) {
      // A timed-out add leaves a half-built worktree and its new branch behind.
      await undoWorktreeAdd(projectPath, worktreePath, branchName);
      throw error;
    }

    await this.preserveFiles(projectPath, worktreePath);

    return {
      id: stableIdFromPath(worktreePath),
      name: taskName,
      branch: branchName,
      path: worktreePath,
      projectId: options.projectId,
      status: 'active',
      createdAt: new Date().toISOString(),
    };
  }

  /**
   * Put a new task branch on origin, in the background: linked to each GitHub
   * issue when there are any, else pushed. Kept out of createWorktree so a
   * create that fails has only local state to undo.
   */
  publishBranch(worktreePath: string, branch: string, issueNumbers: number[]): void {
    // createLinkedBranch needs the branch not to exist on the remote yet.
    if (issueNumbers.length > 0) void this.linkAndPushAsync(worktreePath, branch, issueNumbers);
    else this.pushBranchAsync(worktreePath, branch);
  }

  /** Remove a worktree and clean up branches. Throws a `FolderKeptError`, with the
   *  branches kept too, when its folder can't be deleted. */
  async removeWorktree(
    projectPath: string,
    worktreePath: string,
    branch: string,
    options?: RemoveWorktreeOptions,
  ): Promise<void> {
    const deleteWorktreeDir = options?.deleteWorktreeDir ?? true;
    const deleteLocalBranch = options?.deleteLocalBranch ?? true;
    const deleteRemoteBranch = options?.deleteRemoteBranch ?? true;

    const kept = async (reason: string, cause?: unknown) => {
      const isBranchKept =
        (deleteLocalBranch || deleteRemoteBranch) &&
        (await branchLocation(projectPath, branch)) === 'local';
      const left = { path: worktreePath, reason, branch: isBranchKept ? branch : null };
      return new FolderKeptError(left, cause);
    };

    // Safety: never remove the project directory itself
    if (samePath(worktreePath, projectPath)) throw await kept("It is the project's own folder.");

    if (deleteWorktreeDir) {
      const [main] = await listWorktrees(projectPath).catch((err: unknown) => {
        caught('worktree.listToRemove', err);
        return [];
      });
      // Git lists the main checkout first. Its folder is the repository.
      if (main && samePath(main.path, worktreePath)) {
        throw await kept("It is the repository's main checkout.");
      }
      try {
        await deleteWorktree(projectPath, worktreePath);
      } catch (err) {
        throw await kept(whyKept(worktreePath, err), err);
      }
    }

    // Git keeps the local branch while another worktree has it; origin's stays with it, and both
    // stay where git can't say. Asked after the prune above, as an entry whose folder is gone
    // holds nothing.
    const holders = await worktreesHolding(projectPath, branch).catch((err: unknown) => {
      caught('worktree.listHolders', err);
      return null;
    });
    if (!holders || holders.some((holder) => !samePath(holder, worktreePath))) return;

    // Read what the remote branch may be before the local branch (and its
    // upstream config) goes.
    const remoteBranch = deleteRemoteBranch ? await ownPushedBranch(projectPath, branch) : null;

    if (deleteLocalBranch) {
      try {
        await runGit(projectPath, ['branch', '-D', branch], GIT_LOCAL_TIMEOUT_MS);
      } catch (err) {
        // May not exist
        caught('worktree.deleteBranch', err);
      }
    }

    // Delete remote branch (best effort, non-blocking), only while it is still
    // where the task last pushed it: the lease refuses it once anyone moved it.
    if (remoteBranch)
      deleteOwnPushedBranch(projectPath, remoteBranch).catch((err: unknown) =>
        caught('worktree.deleteRemoteBranch', err),
      );
  }

  /** The ref a new task branch starts from: `override`, else the project's default branch. */
  async resolveBaseRef(projectPath: string, override?: string): Promise<string> {
    if (override) return override;
    return (await projectDefaultBranch(projectPath))?.ref ?? 'main';
  }

  /** Copy preserved files (.env, etc) from source to target. */
  private async preserveFiles(from: string, to: string): Promise<void> {
    for (const pattern of PRESERVE_PATTERNS) {
      // Simple glob: if no wildcard, just check exact file
      if (!pattern.includes('*')) {
        const srcFile = path.join(from, pattern);
        const destFile = path.join(to, pattern);
        if (fs.existsSync(srcFile) && !fs.existsSync(destFile)) {
          try {
            fs.copyFileSync(srcFile, destFile, fs.constants.COPYFILE_EXCL);
          } catch {
            // Skip if exists
          }
        }
      } else {
        // For wildcard patterns, list files and match
        try {
          const files = fs.readdirSync(from);
          const regex = new RegExp('^' + pattern.replace(/\./g, '\\.').replace(/\*/g, '.*') + '$');
          for (const file of files) {
            if (regex.test(file)) {
              const srcFile = path.join(from, file);
              const destFile = path.join(to, file);
              if (!fs.existsSync(destFile)) {
                try {
                  fs.copyFileSync(srcFile, destFile, fs.constants.COPYFILE_EXCL);
                } catch {
                  // Skip
                }
              }
            }
          }
        } catch (err) {
          // Skip
          caught('worktree.preserve', err);
        }
      }
    }
  }

  private async linkAndPushAsync(
    cwd: string,
    branch: string,
    issueNumbers: number[],
  ): Promise<void> {
    try {
      // createLinkedBranch creates the remote branch and links it, so it runs
      // before any push: it fails for a branch already on the remote.
      await this.linkIssuesAsync(cwd, branch, issueNumbers);
      // The branch now exists on origin (via createLinkedBranch); set tracking.
      await runGit(
        cwd,
        ['branch', '--set-upstream-to', `origin/${branch}`, branch],
        GIT_LOCAL_TIMEOUT_MS,
      );
    } catch (err) {
      // Fallback: just push normally if linking failed
      caught('worktree.trackLinked', err);
      this.pushBranchAsync(cwd, branch);
    }
  }

  private async linkIssuesAsync(
    cwd: string,
    branch: string,
    issueNumbers: number[],
  ): Promise<void> {
    let linked = false;
    let unsure = false;
    const failed = new Map<string, { state: string; nums: number[] }>();
    for (const num of issueNumbers) {
      try {
        const issueUrl = await linkGithubBranch(cwd, num, branch);
        linked = true;
        toastRenderer({
          kind: 'success',
          title: `Issue #${num} linked to branch '${branch}'`,
          action: { type: 'openUrl', label: 'Open', url: issueUrl },
        });
      } catch (err) {
        // Never the error itself: it holds the whole query and its output.
        const failure = await githubCliFailure(err, async () =>
          getGithubCliStatus(githubCliHost(await getOriginUrl(cwd))),
        );
        const why = failure instanceof Error ? failure.message : String(failure);
        caught('worktree.linkIssue', failure, `${branch} is not linked to issue #${num}`);
        // Only logged where no link could have been made: without push rights,
        // and once an issue is linked, as that put the branch on GitHub and
        // createLinkedBranch only links one it creates.
        if (linked || failure instanceof GithubNoPushError) continue;
        // GitHub has the branch from the link that timed out, which is told already.
        if (unsure && failure instanceof GithubNoLinkError) continue;
        const maybe = failure instanceof GithubLinkUnsureError;
        unsure ||= maybe;
        const told = failed.get(why) ?? {
          state: maybe ? 'may not be linked' : 'not linked',
          nums: [],
        };
        told.nums.push(num);
        failed.set(why, told);
      }
    }
    for (const [why, { state, nums }] of failed) {
      const issues = nums.map((num) => `#${num}`).join(', ');
      toastRenderer({
        kind: 'error',
        title: `${nums.length > 1 ? 'Issues' : 'Issue'} ${issues} ${state} to branch '${branch}'`,
        description: why,
        lasting: true,
      });
    }
  }

  private pushBranchAsync(cwd: string, branch: string): void {
    runGit(cwd, ['push', '-u', 'origin', branch], GIT_PUSH_TIMEOUT_MS).catch((err: unknown) => {
      // Best effort: no remote is fine, so it is only logged.
      caught('worktree.push', RemoteError.of('Could not push', err), branch);
    });
  }

  /** Create a git worktree for an existing branch. */
  async createWorktreeFromExistingBranch(
    projectPath: string,
    taskName: string,
    branch: string,
    options: { projectId: string },
  ): Promise<WorktreeInfo> {
    // eslint-disable-next-line no-control-regex
    const hasControlChars = /[\x00-\x1f\x7f]/.test(branch);
    if (
      !branch ||
      branch.startsWith('-') ||
      hasControlChars ||
      /[ ~^:?*\\[\]@{]/.test(branch) ||
      branch.includes('..') ||
      branch.endsWith('.lock') ||
      branch.endsWith('/')
    ) {
      throw new Error(`Invalid branch name: '${branch}'`);
    }

    // `git worktree add <path> <branch>` needs a local branch; a remote-only one
    // takes `-b <branch> --track origin/<branch>`. Origin is the only remote
    // looked at, as in the branch list New task offers.
    const location = await branchLocation(projectPath, branch);
    if (!location) throw new Error(`Branch '${branch}' not found`);

    const worktreesDir = await this.ensureWorktreesDir(projectPath);
    const worktreePath = path.join(worktreesDir, `${slugify(branch)}-${shortHash()}`);
    const worktreeArgs =
      location === 'local'
        ? ['worktree', 'add', worktreePath, branch]
        : ['worktree', 'add', '-b', branch, '--track', worktreePath, `origin/${branch}`];

    try {
      await runGit(projectPath, worktreeArgs, CHECKOUT_MS);
    } catch (error: unknown) {
      const stderr = gitStderr(error);
      caught('worktree.addExisting', error, `${branch} was not checked out at ${worktreePath}`);
      if (/already (checked out|used by worktree)/i.test(stderr)) {
        throw wrapGitError(`Branch '${branch}' is already checked out in another worktree`, error);
      }
      throw error;
    }

    try {
      await this.preserveFiles(projectPath, worktreePath);
    } catch (error) {
      // preserveFiles failed after the worktree was registered — roll back so
      // the branch isn't left half-checked-out and blocking future creates.
      caught('worktree.preserveExisting', error, `files were not kept in ${worktreePath}`);
      try {
        await deleteWorktree(projectPath, worktreePath);
      } catch (cleanupError) {
        caught('worktree.undoExisting', cleanupError, `${worktreePath} stays`);
      }
      throw error;
    }

    // No GitHub branch link for an existing branch: createLinkedBranch creates
    // the branch on the remote (a push nobody asked for), and fails for one
    // already there. The task lifecycle comments the branch on linked issues instead.

    return {
      id: stableIdFromPath(worktreePath),
      name: taskName,
      branch,
      path: worktreePath,
      projectId: options.projectId,
      status: 'active',
      createdAt: new Date().toISOString(),
    };
  }

  /**
   * Where a project's task worktrees live: `<repo>/.claude/worktrees/`, Claude
   * Code's own layout, so `claude agents --cwd <repo>` lists task sessions and a
   * background session there is not re-isolated.
   */
  getWorktreesDir(projectPath: string): string {
    return path.join(path.resolve(projectPath), '.claude', 'worktrees');
  }

  /**
   * Create the worktrees dir if needed and make sure the main checkout ignores
   * it (via `.git/info/exclude`, never the tracked `.gitignore`). Returns the dir.
   */
  async ensureWorktreesDir(projectPath: string): Promise<string> {
    const worktreesDir = this.getWorktreesDir(projectPath);
    if (!fs.existsSync(worktreesDir)) {
      fs.mkdirSync(worktreesDir, { recursive: true });
    }
    await this.ensureWorktreesExcluded(projectPath);
    return worktreesDir;
  }

  /**
   * Append `.claude/worktrees/` to the repository's private exclude file, so
   * task worktrees never show as untracked. Idempotent and best effort.
   */
  async ensureWorktreesExcluded(projectPath: string): Promise<void> {
    try {
      await ensureGitExcluded(projectPath, WORKTREES_EXCLUDE_ENTRY);
    } catch (err) {
      caught('worktree.exclude', err, `.git/info/exclude of ${projectPath} was not updated`);
    }
  }
}

/**
 * Deletes a worktree's folder, then git's entry for it, which git may have
 * pruned already; throws with the entry kept when the folder can't be deleted.
 * Not `git worktree remove`: Git for Windows before 2.54 empties the folder a
 * junction in the worktree points to, and a later one leaves the worktree's
 * folder there and reports success.
 */
async function deleteWorktree(projectPath: string, worktreePath: string): Promise<void> {
  await removeTreeOnceFree(worktreePath);
  // Best effort. Prune keeps a locked entry, which would keep the branch too.
  for (const args of [['unlock', worktreePath], ['prune']]) {
    await runGit(projectPath, ['worktree', ...args], GIT_LOCAL_TIMEOUT_MS).catch((err: unknown) =>
      caught('worktree.dropEntry', err),
    );
  }
}

/** Best effort: each step may find nothing to undo. */
async function undoWorktreeAdd(
  projectPath: string,
  worktreePath: string,
  newBranch: string,
): Promise<void> {
  await deleteWorktree(projectPath, worktreePath).catch((err: unknown) =>
    caught('worktree.undoAdd', err),
  );
  await runGit(projectPath, ['branch', '-D', newBranch], GIT_LOCAL_TIMEOUT_MS).catch(
    (err: unknown) => caught('worktree.undoBranch', err),
  );
}

/** Three hex characters that keep a task's branch and folder apart from a same-named one. */
function shortHash(): string {
  return crypto.randomBytes(3).toString('hex').slice(0, 3);
}

function stableIdFromPath(worktreePath: string): string {
  const hash = crypto.createHash('sha1').update(worktreePath).digest('hex').slice(0, 12);
  return `wt-${hash}`;
}

export const worktreeService = new WorktreeService();
