import { hasGit, GitPresenceWatcher, GitService } from '@main/services/git';
import { DatabaseService } from '@main/db';
import { broadcastProjectChanged } from './projectEvents';

/**
 * Re-read whether a project's folder is a git checkout and, when that
 * changed, store it (with the remote and branch a new repository has, none
 * without one) and tell the renderer, whose git views follow
 * `project.isGitRepo`.
 */
async function redetectProjectGit(projectId: string): Promise<void> {
  const project = DatabaseService.getProjects().find((p) => p.id === projectId);
  if (!project) return;
  const isGitRepo = hasGit(project.path);
  if (isGitRepo === project.isGitRepo) return;
  const detected = isGitRepo ? await GitService.detectRepo(project.path) : null;
  DatabaseService.saveProject({
    ...project,
    isGitRepo,
    gitRemote: detected?.remote ?? null,
    gitBranch: detected?.branch ?? null,
  });
  broadcastProjectChanged(projectId);
}

// Built here rather than in git: what a change means (the project's git state) is projects'.
/** Each project folder's `.git` coming or going, watched; each change re-detects the project. */
export const gitPresenceWatcher = new GitPresenceWatcher({
  onChange: (id) => {
    redetectProjectGit(id).catch((err) => console.error('[projectGit] redetect failed', err));
  },
});

/** At startup: follow every project's git presence live. */
export function startProjectGitWatches(): void {
  gitPresenceWatcher.start(DatabaseService.getProjects());
}
