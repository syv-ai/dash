import * as fs from 'fs';
import { broadcast } from '@main/utils/broadcast';
import { databaseService, type TokenStatsRead } from '@main/db';
import { aggregateTokenStats } from './taskTokenAggregator';
import { sessionTranscriptsIn, taskTranscriptDirs } from './taskTranscripts';
import { caught, caughtAs } from '@shared/caught';
import type { TokenStatsRollup } from '@shared/tokenStats';

/**
 * How far a file's mtime may lag the clock a read is stamped with: Linux and
 * Windows stamp a write with the last timer tick (at most 16 ms ago), and a
 * file system that keeps whole seconds rounds down by up to two (FAT). A write
 * that may be later than the read counts as later: at worst one read too many.
 * Kept to the tick where it can be, as a turn's last line lands some 30 ms
 * before the Stop hook that reads it.
 */
const mtimeLagMs = (mtimeMs: number) => (mtimeMs % 1000 === 0 ? 2_000 : 20);

class TokenStatsServiceImpl {
  private running = new Set<string>();
  /** Tasks asked for again while their recompute ran: its read may predate the new turn. */
  private dirty = new Set<string>();
  private backfillRunning = false;
  private readonly quit = new AbortController();

  private get stopped(): boolean {
    return this.quit.signal.aborted;
  }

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
        const readAt = task.tokensBackfilledAt ? Date.parse(task.tokensBackfilledAt) : null;
        // A stamp ahead of the clock (since set back) would hide every change until then.
        const usable = readAt !== null && readAt <= Date.now();
        if (!usable || (await this.changedSince(task, readAt))) {
          await this.recomputeForTask(task.id);
        }
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
    } finally {
      this.backfillRunning = false;
    }
  }

  /** For good (quit): no transcript is opened and no total is written after it. */
  stop(): void {
    this.quit.abort();
  }

  getGlobalStats(): TokenStatsRollup {
    return databaseService.getGlobalTokenStats();
  }

  /** Whether one of the task's transcripts changed since a read that started at `readAt` (epoch ms). */
  private async changedSince(task: TokenStatsRead, readAt: number): Promise<boolean> {
    const sessions = databaseService.getTaskSessions(task.id);
    for (const dir of taskTranscriptDirs(task, sessions)) {
      for (const { sessionId } of sessions) {
        const { main, nested } = await sessionTranscriptsIn(dir, sessionId);
        for (const file of [main, ...nested]) {
          const stat = await fs.promises.stat(file).catch(caughtAs('tokenStats.stat', null));
          if (stat && stat.mtimeMs + mtimeLagMs(stat.mtimeMs) >= readAt) return true;
        }
      }
    }
    return false;
  }

  /**
   * Total the task's transcripts by session. Claude Code deletes old ones, so
   * a session that isn't there to read keeps the totals an earlier read gave
   * it. A read that couldn't finish leaves the stamp alone, so the next boot
   * tries again.
   */
  private async recomputeOnce(taskId: string): Promise<void> {
    try {
      const task = databaseService.getTask(taskId);
      if (!task) return;
      // Before the read, not after: a line appended during it may not be in the total.
      const readAt = new Date();
      const sessions = databaseService.getTaskSessions(taskId);
      const read = await aggregateTokenStats(
        taskTranscriptDirs(task, sessions),
        sessions.map((s) => s.sessionId),
        { signal: this.quit.signal, isCopy: databaseService.getForkedFrom(taskId) !== null },
      );
      // Asked for again: the next run's read stands in for this one, whose stamp
      // would vouch for a session recorded since.
      if (this.stopped || this.dirty.has(taskId)) return;
      const totals = databaseService.recordTokenRead(
        taskId,
        read.sessions,
        read.complete ? readAt : null,
      );
      if (totals) broadcast('tokenStats:totals', { taskId, ...totals });
    } catch (err) {
      if (this.stopped) return;
      caught('tokenStats.recompute', err, `task ${taskId} keeps its last totals`);
    }
  }
}

export const tokenStatsService = new TokenStatsServiceImpl();
