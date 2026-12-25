import { caught } from '@shared/caught';
import { detectRepo, GitPresenceWatcher, hasGit } from '@main/services/git';
import { databaseService } from '@main/db';
import { broadcastProjectChanged } from './projectEvents';

/**
 * Re-read whether a project's folder is a git checkout and, when that
 * changed, store it (with the remote and branch a new repository has, none
 * without one) and tell the renderer, whose git views follow
 * `project.isGitRepo`.
 */
async function redetectProjectGit(projectId: string): Promise<void> {
  const project = databaseService.getProject(projectId);
  if (!project) return;
  const isGitRepo = hasGit(project.path);
  if (isGitRepo === project.isGitRepo) return;
  const detected = isGitRepo ? await detectRepo(project.path) : null;
  // Deleted while `detectRepo` ran: nothing is left to record it on.
  if (!databaseService.getProject(projectId)) return;
  // Only the git fields: a rename while `detectRepo` ran must stay.
  databaseService.saveProject({
    id: projectId,
    isGitRepo,
    gitRemote: detected?.remote ?? null,
    gitBranch: detected?.branch ?? null,
  });
  broadcastProjectChanged(projectId);
}

/** `redetectProjectGit`, its failure logged: never rejects. */
function redetect(projectId: string): Promise<void> {
  return redetectProjectGit(projectId).catch((err) =>
    caught('projectGit.redetect', err, 'redetect failed'),
  );
}

/**
 * Re-detect the listed project whose folder is `folder`, once Dash has run
 * `git init` there: the watcher may not be watching it (an inotify limit, a
 * network mount), and it waits out its debounce. Never rejects.
 */
export async function redetectProjectGitAt(folder: string): Promise<void> {
  const project = databaseService.getListedProjects().find((p) => p.path === folder);
  if (project) await redetect(project.id);
}

// Built here rather than in git: what a change means (the project's git state) is projects'.
/** Each project folder's `.git` coming or going, watched; each change re-detects the project. */
export const gitPresenceWatcher = new GitPresenceWatcher({
  onChange: (id) => void redetect(id),
});

/** At startup: follow every project's git presence live. */
export function startProjectGitWatches(): void {
  gitPresenceWatcher.start(databaseService.getListedProjects());
}
