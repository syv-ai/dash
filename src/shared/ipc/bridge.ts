import type { EventArgs, MainEvent, Unsubscribe } from './events';
import type { InvokeChannel, InvokeMap } from './invoke';
import type { SendChannel, SendMap } from './send';

/**
 * What the preload exposes as `window.electronAPI`, derived from the maps: a
 * method per invoke and send channel, named by the channel's `method`. The
 * preload is checked against it, so a method that is missing, extra, or wired
 * to another channel fails to compile.
 */

/** A bridge function branded with its channel, so one channel's method cannot stand in for another's even when their signatures match. */
type Via<C, A extends unknown[], R> = ((...args: A) => R) & { readonly __channel?: C };

export type InvokeMethod<C extends InvokeChannel> = Via<
  C,
  InvokeMap[C]['params'],
  Promise<InvokeMap[C]['result']>
>;
export type SendMethod<C extends SendChannel> = Via<C, SendMap[C]['args'], void>;
export type ListenerMethod<K extends MainEvent> = Via<
  K,
  [callback: (...args: EventArgs<K>) => void],
  Unsubscribe
>;

export type InvokeBridge = {
  [C in InvokeChannel as InvokeMap[C]['method']]: InvokeMethod<C>;
};

export type SendBridge = {
  [C in SendChannel as SendMap[C]['method']]: SendMethod<C>;
};

/** The one generic subscription; `bus` (`renderer/platform`) is built on it. */
export interface EventBridge {
  on<K extends MainEvent>(channel: K, handler: (...args: EventArgs<K>) => void): Unsubscribe;
}

/**
 * The named listener of each static event channel. Kept until every caller
 * subscribes through `bus.on` (`renderer/platform`), then deleted (plan 11.1);
 * new code does not add to it.
 */
interface ListenerChannels {
  onBeforeQuit: 'app:beforeQuit';
  onFocusTask: 'app:focusTask';
  onShowFile: 'app:showFile';
  onOpenPr: 'app:openPr';
  onToast: 'app:toast';
  onAutoUpdateStatus: 'autoUpdate:status';
  onClaudeUpdateState: 'claudeUpdate:state';
  onMemoryAlert: 'systemHealth:alert';
  onSystemHealthSnapshot: 'systemHealth:snapshot';
  onProjectsChanged: 'projects:changed';
  onTasksChanged: 'tasks:changed';
  onTaskNoticeHeld: 'tasks:noticeHeld';
  onTokenStatsUpdated: 'tokenStats:updated';
  onMemoryNewCount: 'memory:newCount';
  onMemoryChanged: 'memory:changed';
  onAgentScratchpadChanged: 'agent:scratchpadChanged';
  onPtyActivity: 'pty:activity';
  onPtyStatusLine: 'pty:statusLine';
  onUsageLimit: 'pty:usageLimit';
  onRemoteControlStateChanged: 'rc:stateChanged';
  onSessionList: 'session:list';
  onDrawerTabsChanged: 'drawerTabs:changed';
  onPortsConfigChanged: 'ports:configChanged';
  onPortsLiveness: 'ports:liveness';
  onPortsRestartTask: 'ports:restart-task';
  onPortsServiceChanged: 'ports:service:changed';
  onPortsServiceFocusTab: 'ports:service:focusTab';
  onPortsTuiMigrated: 'ports:tui:migrated';
  onWizardShow: 'wizard:show';
  onWizardDismiss: 'wizard:dismiss';
  onScaffoldData: 'scaffold:data';
  onScaffoldExit: 'scaffold:exit';
  onCommitEvent: 'git:commitEvent';
  onGitFileChanged: 'git:fileChanged';
  onEditorTreeChanged: 'editor:treeChanged';
  onDiffCommentsChanged: 'diffComments:changed';
  onLspDiagnostics: 'lsp:diagnostics';
  onLspStatus: 'lsp:status';
}

export type ListenerBridge = {
  [M in keyof ListenerChannels]: ListenerMethod<ListenerChannels[M]>;
} & {
  onPtyData: (
    id: string,
    callback: (...args: EventArgs<`pty:data:${string}`>) => void,
  ) => Unsubscribe;
  onPtyExit: (
    id: string,
    callback: (...args: EventArgs<`pty:exit:${string}`>) => void,
  ) => Unsubscribe;
  /** An agent outside Dash asks to control it (`open`), or the ask timed out (`!open`): two channels as one callback. */
  onOrchestratorAccessRequest: (
    callback: (request: { id: string; open: boolean }) => void,
  ) => Unsubscribe;
};

export type IpcBridge = InvokeBridge & SendBridge & ListenerBridge & EventBridge;
