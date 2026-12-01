import { broadcast } from '@main/utils/broadcast';
import { DatabaseService } from '@main/db';
import { aggregateTokenStatsForTaskPath } from './taskTokenAggregator';
import type { TokenStatsRollup } from '@shared/types';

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

  getProjectStats(projectId: string): TokenStatsRollup {
    return DatabaseService.getProjectTokenStats(projectId);
  }

  getGlobalStats(): TokenStatsRollup {
    return DatabaseService.getGlobalTokenStats();
  }

  private async recomputeOnce(taskId: string): Promise<void> {
    try {
      const task = DatabaseService.getTask(taskId);
      if (!task) return;
      // In a folder other tasks share, only this task's own sessions count.
      const sessions = DatabaseService.sharesTranscriptDir(task)
        ? new Set(DatabaseService.getTaskSessionIds(taskId))
        : undefined;
      const stats = await aggregateTokenStatsForTaskPath([task.path, task.previousPath], sessions);
      DatabaseService.updateTaskTokenStats(taskId, stats);
      broadcast('tokenStats:updated', { taskId, ...stats });
    } catch (err) {
      console.warn('[TokenStatsService] recomputeForTask failed', { taskId, err });
    }
  }
}

export const tokenStatsService = new TokenStatsServiceImpl();
