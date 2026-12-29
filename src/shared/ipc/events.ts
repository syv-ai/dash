import type { FrameKey } from '../keyChord';
import type { ActivityInfo } from '../activity';
import type { AutoUpdateStatus } from '../autoUpdate';
import type { ClaudeBilling } from '../claudeBilling';
import type { Dock, SessionVersion } from '../conversation/dock';
import type { LiveUpdate } from '../conversation/live';
import type { ClaudeUpdateState } from '../claudeUpdate';
import type { LeveledSetting } from '../leveledSettings';
import type { HeldTaskNotice } from '../types';
import type { PortLivenessUpdate } from '../ports';
import type { PrRef } from '../pr';
import type { RemoteControlNotice, RemoteControlState } from '../pty';
import type { AccountReading, UsageLimitHit } from '../rateLimits';
import type { StatusLineData } from '../statusLine';
import type { SupervisorSession } from '../supervisor';
import type { TokenStatsUpdate } from '../tokenStats';
import type { LspDiagnosticsEvent, LspStatusEvent } from '../lsp';
import type { PortsMainToView } from '../portsWizardProtocol';
import type { ShowFileRequest } from '../showFile';
import type { MainSettings } from '../mainSettings';
import type { MemoryAlert, SystemHealthSnapshot } from '../systemHealth';
import type { CommitStreamEvent } from '../git';
import type { ToastPayload } from '../toast';

/**
 * Every channel main sends to the renderer, with its payload: one value per
 * event, or none. Main sends through `broadcast`/`sendTo`
 * (`main/utils/broadcast.ts`), the preload listens through `on`, and the
 * renderer subscribes with `bus.on` (`renderer/platform`), all typed by this map.
 */
export interface MainEvents {
  /** `projectId` is absent when main couldn't look the task's project up; then only the task is selected. */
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
  /** A click on an app menu item: the renderer runs that command where focus is. */
  'app:runCommand': { id: string };
  /** A chord of `app:setFrameChords` that the person pressed in a frame, which its page never heard of. */
  'app:frameKey': FrameKey;
  /** A link a page tried to open in a new window, for that window's link flow to ask main about. */
  'links:incoming': { url: string };
  'autoUpdate:status': AutoUpdateStatus;
  'claudeUpdate:state': ClaudeUpdateState;
  'systemHealth:alert': MemoryAlert;
  /** Null before the first sample, and while the health icon is off. */
  'systemHealth:snapshot': SystemHealthSnapshot | null;
  /** Dev runs only, where the memory log is kept: send it this moment's report (`devMemory:report`). */
  'devMemory:requestReport': void;

  // Settings and accounts
  /** The settings main keeps, all of them, as one changed. */
  'settings:values': MainSettings;
  /** An account was added, renamed or removed. */
  'accounts:changed': { count: number };
  /** Some place's own value of the setting changed: what others inherit may too. */
  'levels:changed': { key: LeveledSetting };

  // Projects and tasks
  /** Main added or changed a project (the control API added one, its folder became a git checkout). */
  'project:changed': { projectId: string };
  /** A project's tasks changed in main (created, archived, restored, deleted). */
  'task:changed': { projectId: string };
  /** A task's notice to whoever messaged it reached none of their watches; Dash holds it. */
  'task:noticeHeld': HeldTaskNotice;
  /** A task's token totals, recounted. */
  'tokenStats:totals': TokenStatsUpdate;
  /** A project's new-memory count changed (main watches every project's memory folder). */
  'memory:newCount': { projectId: string; count: number };
  /** Something in a project's memory folder changed. */
  'memory:changed': { projectId: string; dir: string };
  'agent:scratchpadChanged': { taskId: string };
  /** A transcript of a watched task's sessions was written. */
  'conversation:changed': { taskId: string };
  /** The foot of a watched task's conversation: the message box, or what its session asks. */
  'conversation:dock': { taskId: string; dock: Dock; claude: SessionVersion };
  /** What a watched task's session does that its transcript doesn't hold yet; the first has all of it. */
  'conversation:live': { taskId: string; update: LiveUpdate };

  // Sessions and terminals
  'pty:activity': Record<string, ActivityInfo>;
  'pty:statusLine': Record<string, StatusLineData>;
  /** How each task's session is billed, by task id, where its sign-in says (ClaudeBillingService). */
  'claude:billing': Record<string, ClaudeBilling>;
  /** The usage limit each account is at, by account id, one at none left out; sent on every change. */
  'usage:limit': Record<string, UsageLimitHit>;
  /** What each account has used of its limits, by account id, one that reported none left out; sent on every change (LimitReadingsService). */
  'usage:rateLimits': Record<string, AccountReading>;
  /** News of a task's remote control the person should see. */
  'pty:remoteControlNotice': RemoteControlNotice;
  /** A PTY's remote control state, or null once it has none. */
  'pty:remoteControlChanged': { ptyId: string; state: RemoteControlState | null };
  /** The supervisor's sessions, after every reconcile. */
  'session:list': SupervisorSession[];
  /** A task's drawer tabs changed. */
  'drawerTabs:changed': { taskId: string };
  [channel: `pty:data:${string}`]: string;
  /** `reattach`: Dash cycled the task's session and is starting it again, so an agent pane re-attaches. */
  [channel: `pty:exit:${string}`]: { exitCode: number; signal?: number; reattach?: boolean };

  // Ports and wizards
  'ports:configChanged': { taskId: string };
  'ports:liveness': PortLivenessUpdate;
  /** The ports wizard asks to restart a task's services. */
  'ports:restartRequested': { taskId: string };
  'service:changed': { taskId: string };
  'service:focusTab': { taskId: string; tabId: string; reset: boolean };
  'wizard:migrated': { fromTaskId: string; toTaskId: string; projectId: string };
  'wizard:show': { featureId: string; taskId: string; msg: PortsMainToView };
  'wizard:dismiss': { featureId: string; taskId: string };
  'scaffold:exit': { sessionId: string; exitCode: number; resultPath: string | null };

  // Git, editor and review
  'git:commitEvent': { requestId: string; event: CommitStreamEvent };
  /** The git internals under a git hold (`watch:hold`, by its `id`) changed. */
  'git:statusChanged': { id: string };
  /** A file or folder under a watched `cwd` came, went or was renamed. */
  'editor:treeChanged': { cwd: string };
  /** Dash stopped answering while these pages ran their scripts, so main ended them (`PageGuard`): each file version as `editor:servePage` named it. */
  'editor:pagesStopped': { versions: string[] };
  /** A served page that is heard said something: untrusted, whatever it is. `version` as `editor:servePage` had it. */
  'editor:pageSaid': { address: string; version: string; said: string };
  /** A task's diff comments changed outside the editor (agent drafts, a submit). */
  'diffComments:changed': { taskId: string };
  /** The PRs linked to a task changed: one its session opened, or one linked or unlinked. */
  'pr:linkedChanged': { taskId: string };
  /** Diagnostics for a document this window opened; drop when `version` is older than the model's. */
  'lsp:diagnostics': LspDiagnosticsEvent;
  /** The language servers Dash runs for a worktree changed. */
  'lsp:statusChanged': LspStatusEvent;
}

export type MainEvent = keyof MainEvents;

/**
 * The events that carry main's whole state each time, so `events:snapshot`
 * answers the same payload for a first read. A delta or a keyed event
 * (`pty:remoteControlChanged`, `memory:newCount`) is not one.
 */
export const SNAPSHOT_EVENTS = [
  'pty:activity',
  'pty:statusLine',
  'claude:billing',
  'usage:limit',
  'usage:rateLimits',
  'session:list',
  'autoUpdate:status',
  'claudeUpdate:state',
  'settings:values',
  'systemHealth:snapshot',
] as const satisfies readonly MainEvent[];

export type SnapshotEvent = (typeof SNAPSHOT_EVENTS)[number];

/** A channel map's arguments for one channel: its payload, or none for `void`. */
export type PayloadArgs<M, K extends keyof M> = M[K] extends void ? [] : [payload: M[K]];

/** One payload per event, or none. Multi-argument sends are not allowed. */
export type EventArgs<K extends MainEvent> = PayloadArgs<MainEvents, K>;

export type Unsubscribe = () => void;
