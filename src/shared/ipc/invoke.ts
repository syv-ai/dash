import type { AgentInvoke } from './invoke/agent';
import type { AppInvoke } from './invoke/app';
import type { AutoUpdateInvoke } from './invoke/autoUpdate';
import type { AzureDevOpsInvoke } from './invoke/azureDevOps';
import type { ClaudeUpdateInvoke } from './invoke/claudeUpdate';
import type { DbInvoke } from './invoke/db';
import type { DiffCommentsInvoke } from './invoke/diffComments';
import type { DrawerTabsInvoke } from './invoke/drawerTabs';
import type { EditorInvoke } from './invoke/editor';
import type { EventsInvoke } from './invoke/events';
import type { GitInvoke } from './invoke/git';
import type { GithubInvoke } from './invoke/github';
import type { LinksInvoke } from './invoke/links';
import type { LspInvoke } from './invoke/lsp';
import type { MemoryInvoke } from './invoke/memory';
import type { PortsInvoke } from './invoke/ports';
import type { PrReviewInvoke } from './invoke/prReview';
import type { ProjectSourceInvoke } from './invoke/projectSource';
import type { PtyInvoke } from './invoke/pty';
import type { ServicesInvoke } from './invoke/services';
import type { SessionInvoke } from './invoke/session';
import type { SlashCommandInvoke } from './invoke/slashCommand';
import type { SystemHealthInvoke } from './invoke/systemHealth';
import type { TaskInvoke } from './invoke/task';
import type { TelemetryInvoke } from './invoke/telemetry';
import type { TokenStatsInvoke } from './invoke/tokenStats';
import type { WatchInvoke } from './invoke/watch';
import type { WizardInvoke } from './invoke/wizard';
import type { WorkspaceConfigInvoke } from './invoke/workspaceConfig';

/**
 * Every channel the renderer invokes and awaits, one interface per handler
 * module (`main/ipc/<domain>Ipc.ts`). Main registers each with `handle`
 * (`main/ipc/handle.ts`), the preload exposes each as its `method`, and
 * `InvokeBridge` (`./bridge`) derives `window.electronAPI` from it.
 */
export interface InvokeMap
  extends
    AgentInvoke,
    AppInvoke,
    AutoUpdateInvoke,
    AzureDevOpsInvoke,
    ClaudeUpdateInvoke,
    DbInvoke,
    DiffCommentsInvoke,
    DrawerTabsInvoke,
    EditorInvoke,
    EventsInvoke,
    GitInvoke,
    GithubInvoke,
    LinksInvoke,
    LspInvoke,
    MemoryInvoke,
    PortsInvoke,
    PrReviewInvoke,
    ProjectSourceInvoke,
    PtyInvoke,
    ServicesInvoke,
    SessionInvoke,
    SlashCommandInvoke,
    SystemHealthInvoke,
    TaskInvoke,
    TelemetryInvoke,
    TokenStatsInvoke,
    WatchInvoke,
    WizardInvoke,
    WorkspaceConfigInvoke {}

export type InvokeChannel = keyof InvokeMap;

/** Channels whose bridge arguments go over the wire unchanged. Only these may use the preload's `call()`. */
export type PassThrough = {
  [C in InvokeChannel]: InvokeMap[C]['params'] extends InvokeMap[C]['wire']
    ? InvokeMap[C]['wire'] extends InvokeMap[C]['params']
      ? C
      : never
    : never;
}[InvokeChannel];
