import * as fs from 'fs';
import { broadcast } from '@main/utils/broadcast';
import { databaseService, type TokenStatsRead } from '@main/db';
import { aggregateTokenStats } from './taskTokenAggregator';
import { sessionTranscriptsIn, taskTranscriptDirs } from './taskTranscripts';
import type { TokenStatsRollup } from '@shared/tokenStats';

/**
 * How far a file's mtime may lag the clock a read is stamped with: Linux
 * stamps a write with the last timer tick, and some file systems keep whole
 * seconds, FAT two. A write this close before a read counts as after it, which
 * costs one more read; the other way round its tokens would be lost.
 */
const MTIME_LAG_MS = 2_000;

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

  /**
   * Bring every total up to its transcripts (boot): a turn that ended while
   * Dash was closed, or whose recompute the last quit cut off, has no hook to
   * ask for it. Archived tasks too, as they count in the global total.
   */
  async backfillPending(): Promise<void> {
    if (this.stopped || this.backfillRunning) return;
    this.backfillRunning = true;
    try {
      for (const task of databaseService.listTokenStatsReads()) {
        if (this.stopped) return;
        const readAt = task.tokensBackfilledAt;
        if (!readAt || (await this.changedSince(task, readAt))) {
          await this.recomputeForTask(task.id);
        }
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

  /** Whether one of the task's transcripts changed since a read that started at `readAt`. */
  private async changedSince(task: TokenStatsRead, readAt: string): Promise<boolean> {
    const since = Date.parse(readAt) - MTIME_LAG_MS;
    const sessions = databaseService.getTaskSessions(task.id);
    const ids = sessions.map((s) => s.sessionId);
    for (const dir of taskTranscriptDirs(task, sessions)) {
      for (const file of await sessionTranscriptsIn(dir, ids)) {
        if (this.stopped) return false;
        const stat = await fs.promises.stat(file).catch(() => null);
        if (stat && stat.mtimeMs >= since) return true;
      }
    }
    return false;
  }

  private async recomputeOnce(taskId: string): Promise<void> {
    try {
      const task = databaseService.getTask(taskId);
      if (!task) return;
      // Before the read, not after: a line appended during it may not be in the total.
      const readAt = new Date();
      const sessions = databaseService.getTaskSessions(taskId);
      const stats = await aggregateTokenStats(
        taskTranscriptDirs(task, sessions),
        new Set(sessions.map((s) => s.sessionId)),
      );
      if (this.stopped) return;
      databaseService.updateTaskTokenStats(taskId, stats, readAt);
      broadcast('tokenStats:totals', { taskId, ...stats });
    } catch (err) {
      console.warn('[TokenStatsService] recomputeForTask failed', { taskId, err });
    }
  }
}

export const tokenStatsService = new TokenStatsServiceImpl();
