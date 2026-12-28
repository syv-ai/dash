import { sessionsByJob, type SupervisorSession } from '@shared/supervisor';
import type { StoredTask } from '@shared/types';
import { jobOf, keyOf } from '@main/services/claude';
import { supervisorService } from '@main/services/session';

/** The task's row in the last listing, of its own account's jobs; none while its job is being replaced. */
export function listedRow(task: StoredTask | undefined): SupervisorSession | undefined {
  const job = jobOf(task);
  return job ? sessionsByJob(supervisorService.getSessions()).get(keyOf(job)) : undefined;
}
