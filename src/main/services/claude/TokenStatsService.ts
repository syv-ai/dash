import { broadcast } from '@main/utils/broadcast';
import { DatabaseService } from '@main/db';
import { aggregateTokenStats } from './taskTokenAggregator';
import { taskTranscriptDirs } from './taskTranscripts';
import type { TokenStatsRollup } from '@shared/tokenStats';

class TokenStatsServiceImpl {
  private running = new Set<string>();
  /** Tasks asked for again while their recompute ran: its read may predate the new turn. */
  private dirty = new Set<string>();
  private backfillRunning = false;

  /** Re-read a task's transcripts; a call during a run queues one more run, never a second at once. */
  async recomputeForTask(taskId: string): Promise<void> {
    if (this.running.has(taskId)) {
      this.dirty.add(taskId);
      return;
    }
    this.running.add(taskId);
    try {
      do {
        this.dirty.delete(taskId);
        await this.recomputeOnce(taskId);
      } while (this.dirty.has(taskId));
    } finally {
      this.running.delete(taskId);
    }
  }

  async backfillPending(): Promise<void> {
    if (this.backfillRunning) return;
    this.backfillRunning = true;
    try {
      const pending = DatabaseService.listTasksNeedingBackfill();
      for (const t of pending) {
        await this.recomputeForTask(t.id);
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
    } finally {
      this.backfillRunning = false;
    }
  }

  getGlobalStats(): TokenStatsRollup {
    return DatabaseService.getGlobalTokenStats();
  }

  private async recomputeOnce(taskId: string): Promise<void> {
    try {
      const task = DatabaseService.getTask(taskId);
      if (!task) return;
      const sessions = DatabaseService.getTaskSessions(taskId);
      const stats = await aggregateTokenStats(
        taskTranscriptDirs(task, sessions),
        new Set(sessions.map((s) => s.sessionId)),
      );
      DatabaseService.updateTaskTokenStats(taskId, stats);
      broadcast('tokenStats:totals', { taskId, ...stats });
    } catch (err) {
      console.warn('[TokenStatsService] recomputeForTask failed', { taskId, err });
    }
  }
}

export const tokenStatsService = new TokenStatsServiceImpl();
