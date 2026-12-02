import type { IpcResponse } from '../../ipcResponse';
import type { Invoke } from '../contract';

/** Something main watches or runs while a page holds it; a release names the same topic. */
export type WatchTopic =
  /** The task session's scratchpad: its files, or a new session's folder (`agent:scratchpadChanged`). */
  | { kind: 'scratchpad'; taskId: string }
  /** A checkout's git internals (`git:statusChanged`); a release reads only `id`. */
  | { kind: 'git'; id: string; cwd: string }
  /** Entries under `cwd` coming, going or renamed, for the all-files tree (`editor:treeChanged`). */
  | { kind: 'tree'; cwd: string }
  /** The task's port liveness, and its `.dash/ports.json` watch. */
  | { kind: 'ports'; taskId: string }
  /** The task's drawer tabs, for this page (`drawerTabs:changed`). */
  | { kind: 'drawerTabs'; taskId: string }
  /** System health's live sampling, while the health popover is open. */
  | { kind: 'health' };

export type WatchKind = WatchTopic['kind'];

/**
 * Holds for a page: main starts a topic for its first holder and stops it once
 * the last lets go, reloads or closes (`main/utils/senderWatches.ts`).
 */
export interface WatchInvoke {
  'watch:hold': Invoke<'watchHold', [topic: WatchTopic], IpcResponse<void>>;
  'watch:release': Invoke<'watchRelease', [topic: WatchTopic], IpcResponse<void>>;
}
