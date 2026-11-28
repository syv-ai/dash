import type { StreamSink } from '../registry';
import type { TaskView } from './taskState';

/** A line of `dashctl tasks watch`. */
export type TaskWatchEvent =
  | { event: 'task'; task: TaskView }
  | { event: 'removed'; taskId: string };

/**
 * Something else a watch reports about its tasks, beside their views (e.g. a
 * task's reply to a message): given the watch, it returns its check, which the
 * watch runs after each of its own (every change and every poll) with the
 * views of the tasks watched now. It emits its own lines, async if it likes:
 * `emit` drops them once the watch has ended, and `onEnded` runs its cleanup then.
 */
export type TaskWatchSource = (watch: {
  emit(line: { event: string } & Record<string, unknown>): void;
  ended(): boolean;
  onEnded(cleanup: () => void): void;
}) => (watched: ReadonlyMap<string, TaskView>) => void;

export interface TaskWatchOptions {
  /**
   * The tasks watched now, by id (in scope, not archived). Read again on every
   * change; a throw ends the watch with that error (e.g. the caller's access
   * was turned off).
   */
  read(): Map<string, TaskView>;
  /** Watching one task: the stream ends once it is removed. */
  single: boolean;
  /** Change notifications (activity, the task list); each returns its unsubscribe. */
  subscriptions: Array<(listener: () => void) => () => void>;
  /** How often to re-read anyway, for what fires no event (a session's message address). */
  pollMs: number;
  sources?: TaskWatchSource[];
}

/**
 * Stream the watched tasks: each one's view first, then a `task` line whenever
 * a view changes (only then), and `removed` when a task is deleted or archived.
 * Runs until the stream's signal fires, or the single task watched is removed.
 */
export function watchTasks(opts: TaskWatchOptions, stream: StreamSink): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    /** The last view sent, serialized, by task id. */
    const sent = new Map<string, string>();
    const unsubscribes: Array<() => void> = [];
    let sourceChecks: Array<(watched: ReadonlyMap<string, TaskView>) => void> = [];
    let done = false;

    const finish = (err?: unknown) => {
      if (done) return;
      done = true;
      clearInterval(timer);
      stream.signal.removeEventListener('abort', onAbort);
      for (const unsubscribe of unsubscribes.splice(0)) unsubscribe();
      if (err === undefined) resolve();
      else reject(err);
    };
    const onAbort = () => finish();

    const check = () => {
      if (done) return;
      try {
        const now = opts.read();
        for (const [id, view] of now) {
          const json = JSON.stringify(view);
          if (sent.get(id) === json) continue;
          sent.set(id, json);
          stream.emit({ event: 'task', task: view } satisfies TaskWatchEvent);
        }
        for (const id of [...sent.keys()]) {
          if (now.has(id)) continue;
          sent.delete(id);
          stream.emit({ event: 'removed', taskId: id } satisfies TaskWatchEvent);
          if (opts.single) finish();
        }
        if (done) return;
        for (const sourceCheck of sourceChecks) sourceCheck(now);
      } catch (err) {
        // Not into the emitter that called us (ActivityMonitor, taskEvents).
        finish(err);
      }
    };

    // Before anything can finish the watch, which clears it.
    const timer = setInterval(check, opts.pollMs);
    if (stream.signal.aborted) return finish();
    stream.signal.addEventListener('abort', onAbort);
    const watch = {
      emit: (line: { event: string } & Record<string, unknown>) => {
        if (!done) stream.emit(line);
      },
      ended: () => done,
      onEnded: (cleanup: () => void) => {
        if (done) cleanup();
        else unsubscribes.push(cleanup);
      },
    };
    sourceChecks = (opts.sources ?? []).map((source) => source(watch));
    check();
    if (done) return;
    for (const subscribe of opts.subscriptions) unsubscribes.push(subscribe(check));
  });
}
