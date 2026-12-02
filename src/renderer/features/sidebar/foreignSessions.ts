import type { Project, Task } from '@shared/types';
import type { SupervisorSession } from '@shared/supervisor';
import { pathIn } from '@shared/paths';

/** Job ids and directories every task (any project) owns. */
export function taskOwnership(tasksByProject: Record<string, Task[]>): {
  jobIds: Set<string>;
  paths: Set<string>;
} {
  const jobIds = new Set<string>();
  const paths = new Set<string>();
  for (const list of Object.values(tasksByProject)) {
    for (const t of list) {
      if (t.jobId) jobIds.add(t.jobId);
      paths.add(t.path.replace(/[\\/]+$/, ''));
      if (t.previousPath) paths.add(t.previousPath.replace(/[\\/]+$/, ''));
    }
  }
  return { jobIds, paths };
}

/**
 * Rows of the supervisor listing that live inside `project` and belong to no
 * task. A row is owned when a task recorded its job id, or when it runs in a
 * task's directory: the renderer's task list can lag a fresh dispatch by one
 * reload. Tasks with no branch may share a folder, so a row there is one of
 * theirs, which of them aside; either way it is no stranger's.
 */
export function foreignSessionsFor(
  project: Project,
  sessions: SupervisorSession[],
  owned: { jobIds: Set<string>; paths: Set<string> },
): SupervisorSession[] {
  return sessions.filter((s) => {
    if (pathIn(project.path, s.cwd) === null) return false;
    if (s.id && owned.jobIds.has(s.id)) return false;
    if (owned.paths.has(s.cwd.replace(/[\\/]+$/, ''))) return false;
    return true;
  });
}
