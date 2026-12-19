import type { AdoInvoke } from './invoke/ado';
import type { AppInvoke } from './invoke/app';
import type { ClaudeInvoke } from './invoke/claude';
import type { DiffCommentsInvoke } from './invoke/diffComments';
import type { DrawerTabsInvoke } from './invoke/drawerTabs';
import type { EditorInvoke } from './invoke/editor';
import type { GitInvoke } from './invoke/git';
import type { LspInvoke } from './invoke/lsp';
import type { MemoryInvoke } from './invoke/memory';
import type { PortsInvoke } from './invoke/ports';
import type { PrInvoke } from './invoke/pr';
import type { PrReviewInvoke } from './invoke/prReview';
import type { ProjectInvoke } from './invoke/project';
import type { PtyInvoke } from './invoke/pty';
import type { ServiceInvoke } from './invoke/service';
import type { SessionInvoke } from './invoke/session';
import type { TaskInvoke } from './invoke/task';
import type { WizardInvoke } from './invoke/wizard';
import type { WorkspaceConfigInvoke } from './invoke/workspaceConfig';

/**
 * Every channel the renderer invokes and awaits that is not yet in the
 * contract (`./contracts`), one interface per handler module
 * (`main/ipc/<domain>Ipc.ts`). Main registers each with `handle` (`main/ipc/handle.ts`), the preload exposes each as its `method`, and
 * `InvokeBridge` (`./bridge`) derives `window.electronAPI` from it.
 */
export interface InvokeMap
  extends
    AdoInvoke,
    AppInvoke,
    ClaudeInvoke,
    DiffCommentsInvoke,
    DrawerTabsInvoke,
    EditorInvoke,
    GitInvoke,
    LspInvoke,
    MemoryInvoke,
    PortsInvoke,
    PrInvoke,
    PrReviewInvoke,
    ProjectInvoke,
    PtyInvoke,
    ServiceInvoke,
    SessionInvoke,
    TaskInvoke,
    WizardInvoke,
    WorkspaceConfigInvoke {}

export type InvokeChannel = keyof InvokeMap;
