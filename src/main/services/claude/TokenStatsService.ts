import type { WebContents } from 'electron';
import { broadcast } from '@main/utils/broadcast';
import { DatabaseService } from '@main/services/DatabaseService';
import { aggregateTokenStatsForTaskPath } from './taskTokenAggregator';
import type { TokenStatsRollup } from '@shared/types';

export interface TokenStatsUpdate {
  taskId: string;
  totalTokens: number;
  totalCostUsd: number;
}

class TokenStatsServiceImpl {
  private sender: WebContents | null = null;
  private inflight = new Set<string>();
  private backfillRunning = false;

  setSender(sender: WebContents): void {
    this.sender = sender;
  }

  async recomputeForTask(taskId: string): Promise<void> {
    if (this.inflight.has(taskId)) return;
    this.inflight.add(taskId);
    try {
      const task = DatabaseService.getTask(taskId);
      if (!task) return;
      // In a folder other tasks share, only this task's own sessions count.
      const sessions = DatabaseService.sharesTranscriptDir(task)
        ? new Set(DatabaseService.getTaskSessionIds(taskId))
        : undefined;
      const stats = await aggregateTokenStatsForTaskPath([task.path, task.previousPath], sessions);
      DatabaseService.updateTaskTokenStats(taskId, stats);
      this.broadcast({ taskId, ...stats });
    } catch (err) {
      console.warn('[TokenStatsService] recomputeForTask failed', { taskId, err });
    } finally {
      this.inflight.delete(taskId);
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

  private broadcast(update: TokenStatsUpdate): void {
    if (this.sender && !this.sender.isDestroyed()) {
      try {
        this.sender.send('tokenStats:updated', update);
        return;
      } catch (err) {
        console.warn('[TokenStatsService] sender.send failed, falling back', err);
      }
    }
    broadcast('tokenStats:updated', update);
  }
}

export const tokenStatsService = new TokenStatsServiceImpl();
