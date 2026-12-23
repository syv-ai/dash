import { broadcast } from '@main/utils/broadcast';
import { databaseService } from '@main/db';
import { aggregateTokenStats } from './taskTokenAggregator';
import { taskTranscriptDirs } from './taskTranscripts';
import type { TokenStatsRollup } from '@shared/tokenStats';

class TokenStatsServiceImpl {
  private running = new Set<string>();
  /** Tasks asked for again while their recompute ran: its read may predate the new turn. */
  private dirty = new Set<string>();
  private backfillRunning = false;
  private stopped = false;

  /** Re-read a task's transcripts; a call during a run queues one more run, never a second at once. */
  async recomputeForTask(taskId: string): Promise<void> {
    if (this.stopped) return;
    if (this.running.has(taskId)) {
      this.dirty.add(taskId);
      return;
    }
    this.running.add(taskId);
    try {
      do {
        this.dirty.delete(taskId);
        await this.recomputeOnce(taskId);
      } while (!this.stopped && this.dirty.has(taskId));
    } finally {
      this.running.delete(taskId);
    }
  }

  async backfillPending(): Promise<void> {
    if (this.stopped || this.backfillRunning) return;
    this.backfillRunning = true;
    try {
      const pending = databaseService.listTasksNeedingBackfill();
      for (const t of pending) {
        if (this.stopped) return;
        await this.recomputeForTask(t.id);
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
    } finally {
      this.backfillRunning = false;
    }
  }

  /** For good (quit): no transcript read starts and no total is written after it. */
  stop(): void {
    this.stopped = true;
  }

  getGlobalStats(): TokenStatsRollup {
    return databaseService.getGlobalTokenStats();
  }

  private async recomputeOnce(taskId: string): Promise<void> {
    try {
      const task = databaseService.getTask(taskId);
      if (!task) return;
      const sessions = databaseService.getTaskSessions(taskId);
      const stats = await aggregateTokenStats(
        taskTranscriptDirs(task, sessions),
        new Set(sessions.map((s) => s.sessionId)),
      );
      if (this.stopped) return;
      databaseService.updateTaskTokenStats(taskId, stats);
      broadcast('tokenStats:totals', { taskId, ...stats });
    } catch (err) {
      console.warn('[TokenStatsService] recomputeForTask failed', { taskId, err });
    }
  }
}

export const tokenStatsService = new TokenStatsServiceImpl();
