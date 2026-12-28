import { EventEmitter } from 'events';
import {
  NOTHING_LIVE,
  takeUpdate,
  wholeOf,
  type Live,
  type LivePost,
  type LiveUpdate,
} from '@shared/conversation/live';
import type { SlashCommand } from '@shared/slashCommands';
import type { StoredTask } from '@shared/types';
import { databaseService } from '@main/db';
import { jobOf, keyOf } from '@main/services/claude';
import { isJobRunning, supervisorService } from '@main/services/session';
import { listedRow } from './listedRow';

/**
 * Claude Code writes a line to the transcript 100 ms after it recorded it. A
 * second look is for a busy machine, and for a line that came while the first was awaited.
 */
const WRITTEN_MS = 150;
const SURELY_WRITTEN_MS = 600;

const jobKeyOf = (task: StoredTask | undefined): string | null => {
  const job = jobOf(task);
  return job && keyOf(job);
};

type Follower = (update: LiveUpdate) => void;

/**
 * What each session does that its transcript doesn't hold yet, as Dash's mod in
 * it posts. It is kept for a task no window shows too, so one opened while
 * Claude writes has the reply from its beginning, but it goes only to followers.
 */
export class LiveConversations {
  private readonly held = new Map<string, Live>();
  /** The job each held one is of, by task: its next may be without the mod, and never say the last one's ended. */
  private readonly heldOf = new Map<string, string | null>();
  /** What each session last said the person can run in it, and the job that said so. */
  private readonly commands = new Map<string, { job: string | null; listed: SlashCommand[] }>();
  private readonly followers = new Map<string, Set<Follower>>();
  private readonly recorded = new Map<string, number>();
  private readonly readers = new EventEmitter<Record<string, []>>().setMaxListeners(0);

  constructor() {
    // A session that was killed can't say its reply ended.
    supervisorService.on('sessions', () => {
      for (const taskId of this.held.keys()) if (this.hasStopped(taskId)) this.end(taskId);
    });
  }

  private hasStopped(taskId: string): boolean {
    const task = databaseService.getTask(taskId);
    if (!task || jobKeyOf(task) !== this.heldOf.get(taskId)) return true;
    const row = listedRow(task);
    return !!row && !isJobRunning(row);
  }

  private end(taskId: string): void {
    this.held.delete(taskId);
    this.heldOf.delete(taskId);
    this.recorded.delete(taskId);
    this.tell(taskId, wholeOf(NOTHING_LIVE));
  }

  /** Let go of all that is kept of a deleted task. */
  forget(taskId: string): void {
    this.end(taskId);
    this.commands.delete(taskId);
  }

  private tell(taskId: string, update: LiveUpdate): void {
    for (const follower of this.followers.get(taskId) ?? []) follower(update);
  }

  /** Take in what the mod posted (`livePosts`). */
  take(
    taskId: string,
    { recorded, commands, ...update }: LivePost,
  ): { isTaken: boolean; isWatched: boolean } {
    const isWatched = this.followers.has(taskId);
    if (this.recorded.get(taskId) !== recorded) {
      this.recorded.set(taskId, recorded);
      this.readers.emit(taskId);
    }
    if (commands) {
      const job = jobKeyOf(databaseService.getTask(taskId));
      this.commands.set(taskId, { job, listed: commands });
    }
    const live = takeUpdate(this.held.get(taskId) ?? NOTHING_LIVE, update);
    if (!live) return { isTaken: false, isWatched };
    if (live.blocks.length || live.agents.length || live.scripts.length) {
      if (!this.held.has(taskId))
        this.heldOf.set(taskId, jobKeyOf(databaseService.getTask(taskId)));
      this.held.set(taskId, live);
    } else this.held.delete(taskId);
    this.tell(taskId, update);
    return { isTaken: true, isWatched };
  }

  /** What the person can run in the task's session, as it said itself; null when it hasn't. */
  commandsOf(taskId: string): SlashCommand[] | null {
    const told = this.commands.get(taskId);
    return told && told.job === jobKeyOf(databaseService.getTask(taskId)) ? told.listed : null;
  }

  /**
   * Hear when a task's transcript has something new, which the system's own
   * word on the file can be seconds late with on macOS; returns its end.
   */
  onWritten(taskId: string, read: () => void): () => void {
    let first: NodeJS.Timeout | null = null;
    let second: NodeJS.Timeout | undefined;
    const recorded = () => {
      first ??= setTimeout(() => {
        first = null;
        read();
      }, WRITTEN_MS);
      clearTimeout(second);
      second = setTimeout(read, SURELY_WRITTEN_MS);
    };
    this.readers.on(taskId, recorded);
    return () => {
      this.readers.off(taskId, recorded);
      if (first) clearTimeout(first);
      clearTimeout(second);
    };
  }

  /** Hear a task's updates, the first with all there is; returns its end. */
  follow(taskId: string, follower: Follower): () => void {
    const all = this.followers.get(taskId) ?? new Set();
    this.followers.set(taskId, all.add(follower));
    follower(wholeOf(this.held.get(taskId) ?? NOTHING_LIVE));
    return () => {
      all.delete(follower);
      if (all.size === 0 && this.followers.get(taskId) === all) this.followers.delete(taskId);
    };
  }
}

export const liveConversations = new LiveConversations();
