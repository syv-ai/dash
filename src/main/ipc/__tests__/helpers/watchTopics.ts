import { registerWatchIpc, type WatchTopics } from '../../watchIpc';

/** Register `watch:hold`/`watch:release` with only the topics a test drives; main passes them all (`ipc/index.ts`). */
export function registerWatchTopics(topics: Partial<WatchTopics>): void {
  registerWatchIpc(topics as WatchTopics);
}
