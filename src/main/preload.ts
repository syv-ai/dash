import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type {
  EventArgs,
  InvokeBridge,
  InvokeChannel,
  InvokeMap,
  InvokeMethod,
  ListenerBridge,
  ListenerMethod,
  MainEvent,
  PassThrough,
  SendBridge,
  SendChannel,
  SendMethod,
  Unsubscribe,
} from '../shared/ipc';

// The bridge between the renderer and main, checked against the IPC contract
// (shared/ipc). The preload is sandboxed, so it imports types only and names
// each channel as a literal the types check: a method that is missing, extra
// or wired to another channel fails to compile, and so does an event channel
// missing from STATIC_EVENTS.

/** The bridge method of a channel whose arguments cross IPC unchanged. */
const call = <C extends PassThrough>(channel: C) =>
  ((...args: unknown[]) => ipcRenderer.invoke(channel, ...args)) as InvokeMethod<C>;

/** Invoke a channel with its wire arguments, for a method that reshapes what it is given. */
const wire = <C extends InvokeChannel>(
  channel: C,
  ...args: InvokeMap[C]['wire']
): Promise<InvokeMap[C]['result']> => ipcRenderer.invoke(channel, ...args);

/** The bridge method of a fire-and-forget channel. */
const post = <C extends SendChannel>(channel: C) =>
  ((...args: unknown[]) => ipcRenderer.send(channel, ...args)) as SendMethod<C>;

const invoke = {
  // App
  getAppVersion: call('app:getVersion'),

  // Dialogs
  showOpenDialog: call('app:showOpenDialog'),
  openExternal: call('app:openExternal'),
  clipboardReadText: call('app:clipboardReadText'),
  clipboardHasImage: call('app:clipboardHasImage'),
  openInEditor: call('app:openInEditor'),
  openInIDE: call('app:openInIDE'),
  detectAvailableIDEs: call('app:detectAvailableIDEs'),
  pickExecutable: call('app:pickExecutable'),

  // Database - Projects
  getProjects: call('db:getProjects'),
  saveProject: call('db:saveProject'),
  deleteProject: call('db:deleteProject'),
  archiveProject: call('db:archiveProject'),
  restoreProject: call('db:restoreProject'),

  // Database - Tasks
  getTasks: call('db:getTasks'),
  saveTask: call('db:saveTask'),

  // Task lifecycle (TaskService in main)
  createTask: call('task:create'),
  deleteTask: call('task:delete'),
  archiveTask: call('task:archive'),
  restoreTask: call('task:restore'),
  setTaskDashAccess: call('task:setDashAccess'),
  setTaskFavorite: call('task:setFavorite'),
  setTaskProtected: call('task:setProtected'),
  setTaskLaunchOptions: call('task:setLaunchOptions'),
  getBypassAvailability: call('claude:bypassAvailability'),
  getTaskMessageAddresses: call('task:messageAddresses'),
  getTaskLastActive: call('task:lastActive'),
  reorderTasks: (projectId, orderedTaskIds) =>
    wire('db:reorderTasks', { projectId, orderedTaskIds }),

  // Database - Conversations
  getConversations: call('db:getConversations'),
  getOrCreateDefaultConversation: call('db:getOrCreateDefaultConversation'),

  // Token stats
  getProjectTokenStats: call('tokenStats:getProject'),
  getGlobalTokenStats: call('tokenStats:getGlobal'),

  // Claude auto-memory
  memoryGet: call('memory:get'),
  memoryOpenDir: call('memory:openDir'),
  memoryDelete: call('memory:delete'),
  memoryNewCounts: call('memory:newCounts'),
  memoryMarkSeen: call('memory:markSeen'),

  // The task sidebar's Agent tab
  agentScratchpad: call('agent:scratchpad'),
  agentWatchScratchpad: call('agent:watchScratchpad'),
  agentUnwatchScratchpad: call('agent:unwatchScratchpad'),

  // Worktree
  worktreeMigrationPlan: call('worktree:migrationPlan'),
  worktreeMigrate: call('worktree:migrate'),

  // PTY
  ptyStartDirect: call('pty:startDirect'),
  ptyTrustWorkspace: call('pty:trustWorkspace'),
  ptyStart: call('pty:start'),
  ptyKillAwait: call('pty:kill-await'),
  ptyStopSession: call('pty:stopSession'),
  ptyRestartSession: call('pty:restartSession'),
  ptyListForTask: call('pty:listForTask'),

  // Drawer tabs (per-task tab state owned by main)
  drawerTabsList: call('drawerTabs:list'),
  drawerTabsGetActive: call('drawerTabs:getActive'),
  drawerTabsAdd: call('drawerTabs:add'),
  drawerTabsClose: call('drawerTabs:close'),
  drawerTabsSetActive: call('drawerTabs:setActive'),
  drawerTabsBulkUpsert: call('drawerTabs:bulkUpsert'),
  drawerTabsSubscribe: call('drawerTabs:subscribe'),
  drawerTabsUnsubscribe: call('drawerTabs:unsubscribe'),

  // Ports TUI lifecycle
  ptyStartCommand: call('pty:startCommand'),
  requestWizard: call('wizard:requestStart'),
  wizardActive: call('wizard:active'),
  wizardCompleted: call('wizard:completed'),

  // Activity monitor
  ptyGetAllActivity: call('pty:activity:getAll'),

  // Remote control
  ptyRemoteControlEnable: call('pty:remoteControl:enable'),
  ptyRemoteControlGetAllStates: call('pty:remoteControl:getAllStates'),

  // Status line data (context + cost + rate limits)
  ptyGetAllStatusLine: call('pty:statusLine:getAll'),
  ptyGetUsageLimit: call('pty:usageLimit:get'),

  // Snapshots
  ptyGetSnapshot: call('pty:snapshot:get'),
  ptyClearSnapshot: call('pty:snapshot:clear'),

  // Task context for SessionStart hook
  ptyWriteTaskContext: call('pty:writeTaskContext'),
  ptySetInitialPrompt: call('pty:setInitialPrompt'),
  getControlInfo: call('app:getControlInfo'),
  getClaudeAttribution: call('app:getClaudeAttribution'),

  // GitHub
  githubCheckAvailable: call('github:check-available'),
  githubSearchIssues: (cwd, query) => wire('github:search-issues', { cwd, query }),
  githubGetIssue: (cwd, number) => wire('github:get-issue', { cwd, number }),
  githubPostBranchComment: (cwd, issueNumber, branch) =>
    wire('github:post-branch-comment', { cwd, issueNumber, branch }),

  // PRs and their review (GitHub or Azure DevOps, picked by main from the project's remote)
  prForCheckout: call('pr:forCheckout'),
  prListOpen: call('pr:listOpen'),
  prPrepareBranch: call('pr:prepareBranch'),
  prWriteCiReport: call('pr:writeCiReport'),
  prReviewRelevant: call('prReview:relevant'),
  prReviewLoad: call('prReview:load'),
  prListProject: call('pr:listProject'),
  prDetails: call('pr:details'),
  prReviewSetResolved: call('prReview:setResolved'),
  prReviewReact: call('prReview:react'),
  prReviewSubmit: call('prReview:submit'),
  prReviewReply: call('prReview:reply'),
  prReviewReplyGeneral: call('prReview:replyGeneral'),
  prReviewCheckout: call('prReview:checkout'),
  prReviewSetMode: call('prReview:setMode'),
  prReviewViewed: call('prReview:viewed'),
  prReviewSetViewed: call('prReview:setViewed'),
  prReviewGetSummary: call('prReview:getSummary'),
  prReviewSetSummary: call('prReview:setSummary'),

  // Azure DevOps
  adoCheckConfigured: (projectId) => wire('ado:check-configured', { projectId }),
  adoTestConnection: call('ado:test-connection'),
  adoSaveConfig: (config, projectId) => wire('ado:save-config', { config, projectId }),
  adoGetConfig: (projectId) => wire('ado:get-config', { projectId }),
  adoRemoveConfig: (projectId) => wire('ado:remove-config', { projectId }),
  adoSearchWorkItems: (query, projectId) => wire('ado:search-work-items', { query, projectId }),
  adoGetWorkItem: (id, projectId) => wire('ado:get-work-item', { id, projectId }),
  adoPostBranchComment: (workItemId, branch, projectId) =>
    wire('ado:post-branch-comment', { workItemId, branch, projectId }),

  // Git detection
  detectGit: call('app:detectGit'),
  gitInit: call('git:init'),
  detectClaude: call('app:detectClaude'),

  // Workspace config (.dash/config.json)
  readWorkspaceConfig: call('workspaceConfig:read'),
  writeWorkspaceConfig: call('workspaceConfig:write'),
  readLocalTaskDefaults: call('workspaceConfig:readLocal'),
  writeLocalTaskDefaults: call('workspaceConfig:writeLocal'),
  slashCommandsList: call('slashCommands:list'),
  agentsList: call('agents:list'),

  // Project sources (clone / empty / scaffold)
  projectInspectPath: call('project:inspectPath'),
  projectClone: call('project:clone'),
  projectCreateEmpty: call('project:createEmpty'),
  projectListDir: call('project:listDir'),

  // Git operations
  gitClone: call('git:clone'),
  gitGetStatus: call('git:getStatus'),
  gitGetUpstreamCommits: call('git:getUpstreamCommits'),
  gitGetDiff: call('git:getDiff'),
  gitGetDiffUntracked: call('git:getDiffUntracked'),
  gitStageFiles: call('git:stageFiles'),
  gitStageAll: call('git:stageAll'),
  gitUnstageFiles: call('git:unstageFiles'),
  gitUnstageAll: call('git:unstageAll'),
  gitDiscardFiles: call('git:discardFiles'),
  gitignoreAdd: call('git:gitignoreAdd'),
  gitCommit: call('git:commit'),
  gitCommitStart: call('git:commitStart'),
  gitCommitCancel: (requestId) => wire('git:commitCancel', { requestId }),
  gitPush: call('git:push'),
  gitRemoteBranchExists: call('git:remoteBranchExists'),
  gitCurrentBranch: call('git:currentBranch'),
  gitCheckoutBranch: call('git:checkoutBranch'),
  gitUpdateBranchToRemote: call('git:updateBranchToRemote'),

  // Branch listing
  gitListBranches: call('git:listBranches'),

  // Commit graph
  gitGetCommitGraph: call('git:getCommitGraph'),
  gitGetCommitDetail: call('git:getCommitDetail'),
  gitCommitLinks: call('git:commitLinks'),

  // File watcher
  gitWatch: call('git:watch'),
  gitUnwatch: call('git:unwatch'),

  // Diff editor
  editorReadWorking: call('editor:readWorking'),
  editorReadCommit: call('editor:readCommit'),
  editorWriteWorking: call('editor:writeWorking'),
  editorListCommits: call('editor:listCommits'),
  editorListFilesInCommit: call('editor:listFilesInCommit'),
  editorListRepoFiles: call('editor:listRepoFiles'),
  editorListDir: call('editor:listDir'),
  editorWatchTree: call('editor:watchTree'),
  editorUnwatchTree: call('editor:unwatchTree'),
  editorReadImages: call('editor:readImages'),
  editorReadAgainstBase: call('editor:readAgainstBase'),
  editorBlame: call('editor:blame'),

  // Diff editor comments
  diffCommentsList: call('diffComments:list'),
  diffCommentsUpsert: call('diffComments:upsert'),
  diffCommentsDelete: call('diffComments:delete'),
  diffCommentsPruneForTask: call('diffComments:pruneForTask'),

  // Sessions under Claude Code's supervisor
  sessionList: call('session:list'),
  sessionAttach: call('session:attach'),
  sessionStop: call('session:stop'),
  sessionRemove: call('session:remove'),
  sessionAdopt: call('session:adopt'),

  // Telemetry
  telemetryCapture: (event, properties) => wire('telemetry:capture', { event, properties }),
  telemetryException: call('telemetry:exception'),
  telemetryGetStatus: call('telemetry:getStatus'),
  telemetrySetEnabled: call('telemetry:setEnabled'),

  // Auto-update
  autoUpdateCheck: call('autoUpdate:check'),
  autoUpdateDownload: call('autoUpdate:download'),
  autoUpdateQuitAndInstall: call('autoUpdate:quitAndInstall'),
  autoUpdateGetEnabled: call('autoUpdate:getEnabled'),
  autoUpdateSetEnabled: call('autoUpdate:setEnabled'),
  autoUpdateGetStatus: call('autoUpdate:getStatus'),

  // Claude Code update: live sessions on an older CLI
  claudeUpdateGetState: call('claudeUpdate:getState'),
  claudeUpdateRestart: call('claudeUpdate:restart'),
  claudeUpdateCancel: call('claudeUpdate:cancel'),
  systemHealthHistory: call('systemHealth:history'),

  // Workspace ports
  portsList: call('ports:list'),
  portsRefresh: call('ports:refresh'),
  portsLivenessGet: call('ports:liveness:get'),
  portsUnwatch: call('ports:unwatch'),
  portsOpenUrl: call('ports:openUrl'),
  portsDetect: call('ports:detect'),
  portsWatchConfig: call('ports:watchConfig'),
  portsServiceStart: call('ports:service:start'),
  portsServiceStop: call('ports:service:stop'),
  portsServiceLogs: call('ports:service:logs'),
  portsServiceStartAll: call('ports:service:startAll'),
  portsServiceStopAll: call('ports:service:stopAll'),
  portsServiceStatus: call('ports:service:status'),
  portsServiceReleaseTab: call('ports:service:releaseTab'),

  // Language servers (contract: src/main/ipc/lspIpc.ts)
  lspOpen: call('lsp:open'),
  lspRequest: call('lsp:request'),
  lspStatus: call('lsp:status'),
} satisfies InvokeBridge;

const send = {
  clipboardWriteText: post('app:clipboardWriteText'),
  showItemInFolder: post('app:showItemInFolder'),
  ptyInput: post('pty:input'),
  ptyResize: post('pty:resize'),
  ptyKill: post('pty:kill'),
  wizardMessage: post('wizard:message'),
  ptySaveSnapshot: post('pty:snapshot:save'),
  answerOrchestratorAccess: post('app:orchestratorAccessAnswer'),
  setDesktopNotification: post('app:setDesktopNotification'),
  setCommitAttribution: post('app:setCommitAttribution'),
  setClaudeEnvVars: post('app:setClaudeEnvVars'),
  setSyncShellEnv: post('app:setSyncShellEnv'),
  setDefaultEffort: post('app:setDefaultEffort'),
  setStopSessionsOnQuit: post('app:setStopSessionsOnQuit'),
  setIsDark: post('app:setIsDark'),
  setThemeSource: post('app:setThemeSource'),
  setOrchestratorAccess: post('app:setOrchestratorAccess'),
  scaffoldStart: post('scaffold:start'),
  scaffoldInput: post('scaffold:input'),
  scaffoldResize: post('scaffold:resize'),
  scaffoldKill: post('scaffold:kill'),
  systemHealthConfigure: post('systemHealth:configure'),
  systemHealthSetLive: post('systemHealth:live'),
  lspChange: post('lsp:change'),
  lspClose: post('lsp:close'),
  lspCancel: post('lsp:cancel'),
} satisfies SendBridge;

// ── Events (main → renderer) ────────────────────────────────────────────────

/** Every static channel main sends; `on` refuses any other. */
const STATIC_EVENTS = [
  'agent:scratchpadChanged',
  'app:beforeQuit',
  'app:focusTask',
  'app:openPr',
  'app:orchestratorAccessRequest',
  'app:orchestratorAccessRequestEnded',
  'app:showFile',
  'app:toast',
  'autoUpdate:status',
  'claudeUpdate:state',
  'diffComments:changed',
  'drawerTabs:changed',
  'editor:treeChanged',
  'git:commitEvent',
  'git:fileChanged',
  'lsp:diagnostics',
  'lsp:status',
  'memory:changed',
  'memory:newCount',
  'ports:configChanged',
  'ports:liveness',
  'ports:restart-task',
  'ports:service:changed',
  'ports:service:focusTab',
  'ports:tui:migrated',
  'projects:changed',
  'pty:activity',
  'pty:statusLine',
  'pty:usageLimit',
  'rc:stateChanged',
  'scaffold:data',
  'scaffold:exit',
  'session:list',
  'systemHealth:alert',
  'systemHealth:snapshot',
  'tasks:changed',
  'tasks:noticeHeld',
  'tokenStats:updated',
  'wizard:dismiss',
  'wizard:show',
] as const satisfies readonly MainEvent[];
/** The per-id channel families. */
const EVENT_PREFIXES = ['pty:data:', 'pty:exit:'] as const;

type Listed = (typeof STATIC_EVENTS)[number] | `${(typeof EVENT_PREFIXES)[number]}${string}`;
/** Fails to compile when MainEvents has a channel the lists above leave out. */
const _complete: [MainEvent] extends [Listed] ? true : never = true;
void _complete;

const staticEvents: ReadonlySet<string> = new Set(STATIC_EVENTS);
const isEvent = (channel: string): boolean =>
  staticEvents.has(channel) || EVENT_PREFIXES.some((prefix) => channel.startsWith(prefix));

/**
 * Subscribe to a channel main sends; returns the unsubscribe. The renderer
 * hands the channel over at run time, so one that main never sends is refused.
 */
function on<K extends MainEvent>(
  channel: K,
  handler: (...args: EventArgs<K>) => void,
): Unsubscribe {
  if (!isEvent(channel)) throw new Error(`Not a channel main sends: ${String(channel)}`);
  const listener = (_event: Electron.IpcRendererEvent, ...args: unknown[]) =>
    (handler as (...payload: unknown[]) => void)(...args);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

/** A named listener: the one `on` path under an older name (deleted in plan 11.1). */
const listener = <K extends (typeof STATIC_EVENTS)[number]>(channel: K) =>
  ((callback: (...args: EventArgs<K>) => void) => on(channel, callback)) as ListenerMethod<K>;

const listeners = {
  onTasksChanged: listener('tasks:changed'),
  onTaskNoticeHeld: listener('tasks:noticeHeld'),
  onProjectsChanged: listener('projects:changed'),
  onTokenStatsUpdated: listener('tokenStats:updated'),
  onMemoryNewCount: listener('memory:newCount'),
  onMemoryChanged: listener('memory:changed'),
  onAgentScratchpadChanged: listener('agent:scratchpadChanged'),
  onDrawerTabsChanged: listener('drawerTabs:changed'),
  onPortsRestartTask: listener('ports:restart-task'),
  onPortsTuiMigrated: listener('ports:tui:migrated'),
  onWizardShow: listener('wizard:show'),
  onWizardDismiss: listener('wizard:dismiss'),
  onPtyActivity: listener('pty:activity'),
  onRemoteControlStateChanged: listener('rc:stateChanged'),
  onPtyStatusLine: listener('pty:statusLine'),
  onUsageLimit: listener('pty:usageLimit'),
  onBeforeQuit: listener('app:beforeQuit'),
  onFocusTask: listener('app:focusTask'),
  onShowFile: listener('app:showFile'),
  onOpenPr: listener('app:openPr'),
  onToast: listener('app:toast'),
  onDiffCommentsChanged: listener('diffComments:changed'),
  onScaffoldData: listener('scaffold:data'),
  onScaffoldExit: listener('scaffold:exit'),
  onCommitEvent: listener('git:commitEvent'),
  onGitFileChanged: listener('git:fileChanged'),
  onEditorTreeChanged: listener('editor:treeChanged'),
  onSessionList: listener('session:list'),
  onAutoUpdateStatus: listener('autoUpdate:status'),
  onClaudeUpdateState: listener('claudeUpdate:state'),
  onMemoryAlert: listener('systemHealth:alert'),
  onSystemHealthSnapshot: listener('systemHealth:snapshot'),
  onPortsServiceChanged: listener('ports:service:changed'),
  onPortsServiceFocusTab: listener('ports:service:focusTab'),
  onPortsConfigChanged: listener('ports:configChanged'),
  onPortsLiveness: listener('ports:liveness'),
  onLspDiagnostics: listener('lsp:diagnostics'),
  onLspStatus: listener('lsp:status'),
  onPtyData: (id, callback) => on(`pty:data:${id}`, callback),
  onPtyExit: (id, callback) => on(`pty:exit:${id}`, callback),
  // Two channels as one callback; they become two bus handlers in the control
  // feature's store (plan 8.5g).
  onOrchestratorAccessRequest: (callback) => {
    const offOpened = on('app:orchestratorAccessRequest', (r) =>
      callback({ id: r.id, open: true }),
    );
    const offEnded = on('app:orchestratorAccessRequestEnded', (r) =>
      callback({ id: r.id, open: false }),
    );
    return () => {
      offOpened();
      offEnded();
    };
  },
} satisfies ListenerBridge;

/** Answered here, without asking main (`LocalBridge`, src/types/electron-api.d.ts). */
const local = {
  getPlatform: () => process.platform,
  getHomeDir: () => process.env.HOME ?? process.env.USERPROFILE ?? '',
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
};

contextBridge.exposeInMainWorld('electronAPI', { ...invoke, ...send, ...listeners, ...local, on });
