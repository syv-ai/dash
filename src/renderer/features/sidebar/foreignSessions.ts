import { DEFAULT_ACCOUNT_ID } from '@shared/accounts';
import { trimEnd } from '@shared/trimChars';
import type { Project, Task } from '@shared/types';
import { jobKey, type SupervisorSession } from '@shared/supervisor';
import { pathIn } from '@shared/paths';

/** The jobs (`jobKey`) and directories the tasks own. */
export function taskOwnership(tasks: readonly Task[]): {
  jobs: Set<string>;
  paths: Set<string>;
} {
  const jobs = new Set<string>();
  const paths = new Set<string>();
  for (const t of tasks) {
    if (t.jobId) jobs.add(jobKey({ home: t.sessionHome ?? DEFAULT_ACCOUNT_ID, jobId: t.jobId }));
    paths.add(trimEnd(t.path, '\\/'));
    if (t.previousPath) paths.add(trimEnd(t.previousPath, '\\/'));
  }
  return { jobs, paths };
}

/**
 * Rows of the supervisor listing that live inside `project` and belong to no
 * task. A row is owned when a task recorded its job, or when it runs in a
 * task's directory: the renderer's task list can lag a fresh dispatch by one
 * reload. Tasks with no branch may share a folder, so a row there is one of
 * theirs, which of them aside; either way it is no stranger's.
 */
export function foreignSessionsFor(
  project: Project,
  sessions: SupervisorSession[],
  owned: { jobs: Set<string>; paths: Set<string> },
): SupervisorSession[] {
  return sessions.filter((s) => {
    if (pathIn(project.path, s.cwd) === null) return false;
    if (s.id && owned.jobs.has(jobKey({ home: s.home, jobId: s.id }))) return false;
    if (owned.paths.has(trimEnd(s.cwd, '\\/'))) return false;
    return true;
  });
}
