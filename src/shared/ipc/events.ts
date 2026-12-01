import type {
  ActivityInfo,
  AutoUpdateStatus,
  ClaudeUpdateState,
  HeldTaskNotice,
  PortLivenessUpdate,
  PrRef,
  RemoteControlState,
  StatusLineData,
  SupervisorSession,
  TokenStatsUpdate,
  UsageLimitHit,
} from '../types';
import type { LspDiagnosticsEvent, LspStatusEvent } from '../lsp';
import type { PortsMainToTui } from '../portsTuiProtocol';
import type { ShowFileRequest } from '../showFile';
import type { MemoryAlert, SystemHealthSnapshot } from '../systemHealth';
import type { ToastPayload } from '../toast';

/** What a streamed commit reports: each pre-commit hook as it runs, then the close. */
export type CommitStreamEvent =
  | { type: 'hookResult'; name: string; status: 'Passed' | 'Failed' | 'Skipped' }
  | {
      type: 'hookMeta';
      key: 'id' | 'exit' | 'duration' | 'modified';
      value: string | number | true;
    }
  | { type: 'hookDiagnostic'; text: string }
  | { type: 'rawOutput'; text: string }
  | {
      type: 'close';
      exitCode: number | null;
      signal: NodeJS.Signals | null;
      /** Dash cancelled it. Not read off `signal`: on Windows a tree kill ends git with exit 1. */
      cancelled: boolean;
    };

/**
 * Every channel main sends to the renderer, with its payload: one value per
 * event, or none. Main sends through `broadcast`/`sendTo`
 * (`main/utils/broadcast.ts`), the preload listens through `on`, and the
 * renderer subscribes with `bus.on` (`renderer/platform`), all typed by this map.
 */
export interface MainEvents {
  /** `projectId` is absent only from an older sender; then only the task is selected. */
  'app:focusTask': { taskId: string; projectId?: string };
  /** `dashctl show`: a file for a task's editor to show. */
  'app:showFile': ShowFileRequest;
  /** Show a task in review mode for a PR (the control API's `review.open`). */
  'app:openPr': { taskId: string; projectId: string; pr: PrRef };
  /** An agent outside Dash asks to control it. */
  'app:orchestratorAccessRequest': { id: string };
  /** That ask timed out before the person answered. */
  'app:orchestratorAccessRequestEnded': { id: string };
  'app:toast': ToastPayload;
  /** A link a page tried to open in a new window, for that window's link flow to ask main about. */
  'links:incoming': { url: string };
  'autoUpdate:status': AutoUpdateStatus;
  'claudeUpdate:state': ClaudeUpdateState;
  'systemHealth:alert': MemoryAlert;
  'systemHealth:snapshot': SystemHealthSnapshot;
  /** Dev runs only, where the memory log is kept: send it this moment's report (`devMemory:report`). */
  'devMemory:requestReport': void;

  // Projects and tasks
  /** Main changed the project list (the control API added a project). */
  'projects:changed': void;
  /** A project's tasks changed in main (created, archived, restored, deleted). */
  'tasks:changed': { projectId: string };
  /** A task's notice to whoever messaged it reached none of their watches; Dash holds it. */
  'tasks:noticeHeld': HeldTaskNotice;
  'tokenStats:updated': TokenStatsUpdate;
  /** A project's new-memory count changed (main watches every project's memory folder). */
  'memory:newCount': { projectId: string; count: number };
  /** Something in a project's memory folder changed. */
  'memory:changed': { projectId: string; dir: string };
  'agent:scratchpadChanged': { taskId: string };

  // Sessions and terminals
  'pty:activity': Record<string, ActivityInfo>;
  'pty:statusLine': Record<string, StatusLineData>;
  /** The account's usage limit hit, or null; sent on every change. */
  'pty:usageLimit': UsageLimitHit | null;
  'rc:stateChanged': { ptyId: string; state: RemoteControlState | null };
  /** The supervisor's sessions, after every reconcile. */
  'session:list': SupervisorSession[];
  /** The task whose drawer tabs changed. */
  'drawerTabs:changed': string;
  [channel: `pty:data:${string}`]: string;
  /** `reattach`: Dash cycled the task's session and is starting it again, so an agent pane re-attaches. */
  [channel: `pty:exit:${string}`]: { exitCode: number; signal?: number; reattach?: boolean };

  // Ports and wizards
  'ports:configChanged': { taskId: string };
  'ports:liveness': PortLivenessUpdate;
  /** The task whose services the ports wizard asks to restart. */
  'ports:restart-task': string;
  'ports:service:changed': { taskId: string };
  'ports:service:focusTab': { taskId: string; tabId: string; reset: boolean };
  'ports:tui:migrated': { fromTaskId: string; toTaskId: string; projectId: string };
  'wizard:show': { featureId: string; taskId: string; msg: PortsMainToTui };
  'wizard:dismiss': { featureId: string; taskId: string };
  'scaffold:data': { sessionId: string; data: string };
  'scaffold:exit': { sessionId: string; exitCode: number; resultPath: string | null };

  // Git, editor and review
  'git:commitEvent': { requestId: string; event: CommitStreamEvent };
  /** The id of the git hold (`watch:hold`) whose files changed. */
  'git:fileChanged': string;
  /** A file or folder under a watched `cwd` came, went or was renamed. */
  'editor:treeChanged': { cwd: string };
  /** A task's diff comments changed outside the editor (agent drafts, a submit). */
  'diffComments:changed': { taskId: string };
  /** Diagnostics for a document this window opened; drop when `version` is older than the model's. */
  'lsp:diagnostics': LspDiagnosticsEvent;
  'lsp:status': LspStatusEvent;
}

export type MainEvent = keyof MainEvents;

/**
 * The events that carry main's whole state each time, so `events:snapshot`
 * answers the same payload for a first read. A delta or a keyed event (`rc:stateChanged`,
 * `memory:newCount`) is not one.
 */
export type SnapshotEvent =
  | 'pty:activity'
  | 'pty:statusLine'
  | 'pty:usageLimit'
  | 'autoUpdate:status'
  | 'claudeUpdate:state';

/** One payload per event, or none. Multi-argument sends are not allowed. */
export type EventArgs<K extends MainEvent> = MainEvents[K] extends void
  ? []
  : [payload: MainEvents[K]];

export type Unsubscribe = () => void;
