import type { AppInvoke } from './invoke/app';
import type { AutoUpdateInvoke } from './invoke/autoUpdate';
import type { ClaudeUpdateInvoke } from './invoke/claudeUpdate';
import type { DbInvoke } from './invoke/db';
import type { ProjectSourceInvoke } from './invoke/projectSource';
import type { SystemHealthInvoke } from './invoke/systemHealth';
import type { TaskInvoke } from './invoke/task';
import type { TelemetryInvoke } from './invoke/telemetry';
import type { TokenStatsInvoke } from './invoke/tokenStats';
import type { WorkspaceConfigInvoke } from './invoke/workspaceConfig';
import type { WorktreeInvoke } from './invoke/worktree';

/**
 * Every channel the renderer invokes and awaits, one interface per handler
 * module (`main/ipc/<domain>Ipc.ts`). Main registers each with `handle`
 * (`main/ipc/handle.ts`), the preload exposes each as its `method`, and
 * `InvokeBridge` (`./bridge`) derives `window.electronAPI` from it.
 */
export interface InvokeMap
  extends
    AppInvoke,
    AutoUpdateInvoke,
    ClaudeUpdateInvoke,
    DbInvoke,
    ProjectSourceInvoke,
    SystemHealthInvoke,
    TaskInvoke,
    TelemetryInvoke,
    TokenStatsInvoke,
    WorkspaceConfigInvoke,
    WorktreeInvoke {}

export type InvokeChannel = keyof InvokeMap;

/** Channels whose bridge arguments go over the wire unchanged. Only these may use the preload's `call()`. */
export type PassThrough = {
  [C in InvokeChannel]: InvokeMap[C]['params'] extends InvokeMap[C]['wire']
    ? InvokeMap[C]['wire'] extends InvokeMap[C]['params']
      ? C
      : never
    : never;
}[InvokeChannel];
