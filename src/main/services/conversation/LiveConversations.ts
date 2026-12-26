import { EventEmitter } from 'events';
import {
  NOTHING_LIVE,
  takeUpdate,
  wholeOf,
  type Live,
  type LivePost,
  type LiveUpdate,
} from '@shared/live';
import { databaseService } from '@main/db';
import { isJobRunning, supervisorService } from '@main/services/session';

/**
 * Claude Code writes a line to the transcript 100 ms after it recorded it. A
 * second look is for a busy machine, and for a line that came while the first was awaited.
 */
const WRITTEN_MS = 150;
const SURELY_WRITTEN_MS = 600;

type Follower = (update: LiveUpdate) => void;

/**
 * What each session does that its transcript doesn't hold yet, as Dash's mod in
 * it posts. It is kept for a task no window shows too, so one opened while
 * Claude writes has the reply from its beginning, but it goes only to followers.
 */
export class LiveConversations {
  private readonly held = new Map<string, Live>();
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
    if (!task) return true;
    const row = supervisorService.getSessions().find(({ id }) => id === task.jobId);
    return !!row && !isJobRunning(row);
  }

  private end(taskId: string): void {
    this.held.delete(taskId);
    this.recorded.delete(taskId);
    this.tell(taskId, wholeOf(NOTHING_LIVE));
  }

  private tell(taskId: string, update: LiveUpdate): void {
    for (const follower of this.followers.get(taskId) ?? []) follower(update);
  }

  /** Take in what the mod posted (HookPorts.takeLive). */
  take(
    taskId: string,
    { recorded, ...update }: LivePost,
  ): { isTaken: boolean; isWatched: boolean } {
    const isWatched = this.followers.has(taskId);
    if (this.recorded.get(taskId) !== recorded) {
      this.recorded.set(taskId, recorded);
      this.readers.emit(taskId);
    }
    const live = takeUpdate(this.held.get(taskId) ?? NOTHING_LIVE, update);
    if (!live) return { isTaken: false, isWatched };
    if (live.blocks.length || live.agents.length) this.held.set(taskId, live);
    else this.held.delete(taskId);
    this.tell(taskId, update);
    return { isTaken: true, isWatched };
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
