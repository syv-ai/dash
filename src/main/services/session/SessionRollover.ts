import { caught } from '@shared/caught';
import { sessionsByJob, type SupervisorSession } from '@shared/supervisor';
import { databaseService } from '@main/db';
import { jobOf, keyOf } from '@main/services/claude';
import { taskSessionService } from './TaskSessionService';
import { supervisorService } from './SupervisorService';
import { activityFromSupervisor } from './supervisorSession';

/**
 * Brings a job that started on an older settings file onto the current one.
 * Claude Code reads a task's settings file only as its job starts, so a job
 * from before the file changed (an upgrade of Dash) lacks what was added: its
 * hooks, for one from before they moved there, which leaves Dash with the
 * supervisor's listing alone for it. So does one from before the person chose to
 * see sessions as conversations, or not to. Such a job is restarted in place the
 * first time a listing shows it between turns, never during one: a respawn
 * drops the turn in flight.
 */
class SessionRolloverImpl {
  /** Tasks whose reload is queued or failed this run: each is tried once. */
  private tried = new Set<string>();
  /** One reload at a time: a batch after an upgrade must not start a dozen CLI calls at once. */
  private queue: Promise<void> = Promise.resolve();

  start(): void {
    supervisorService.on('sessions', this.onSessions);
    this.onSessions(supervisorService.getSessions());
  }

  stop(): void {
    supervisorService.removeListener('sessions', this.onSessions);
    this.tried.clear();
  }

  /** What a session is to run on changed: bring over those that can be now. */
  async check(): Promise<void> {
    await taskSessionService.prepareConversations();
    this.onSessions(supervisorService.getSessions());
  }

  private onSessions = (rows: SupervisorSession[]): void => {
    let tasks;
    try {
      tasks = databaseService.getTasksWithSessions();
    } catch (err) {
      caught('sessionRollover.tasks', err, 'the tasks were not read');
      return;
    }
    const byJob = sessionsByJob(rows);
    for (const task of tasks) {
      if (task.shelved || taskSessionService.isOnCurrentSettings(task.id)) continue;
      const row = byJob.get(keyOf(jobOf(task)!));
      // Not listed: its next start dispatches a new job, on the current file.
      if (!row) continue;
      if (row.state === 'stopped') {
        // Asleep: it reads the file as it wakes, so the file only has to be current.
        if (taskSessionService.refreshSettings(task.id)) {
          taskSessionService.noteCurrentSettings(task.id);
        }
        continue;
      }
      // Idle with a process: one without may be starting, on the file as it was.
      if (activityFromSupervisor(row).state !== 'idle' || this.tried.has(task.id)) continue;
      this.tried.add(task.id);
      this.queue = this.queue
        .then(() =>
          // Its conversation, opened meanwhile, brings it over as well.
          taskSessionService.isOnCurrentSettings(task.id)
            ? undefined
            : taskSessionService.reload(task.id),
        )
        // Not reloaded after all (a turn began meanwhile): a later listing tries again.
        .then(() => void this.tried.delete(task.id))
        .catch((err) => caught('sessionRollover.reload', err, `task ${task.id} was not reloaded`));
    }
  };
}

export const sessionRollover = new SessionRolloverImpl();
