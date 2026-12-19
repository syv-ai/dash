import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type {
  ChannelBridge,
  EventArgs,
  InvokeBridge,
  InvokeChannel,
  InvokeMethod,
  MainEvent,
  SendBridge,
  SendChannel,
  SendMethod,
  Unsubscribe,
} from '@shared/ipc';

// The preload is sandboxed and unbundled, so it imports types only: it cannot
// hold the contract's channel list, and `invoke`/`send` pass any `domain:name`
// to main, which registers only the contract's. A method still in the maps is
// named here as a literal the types check: one missing, extra or wired to
// another channel fails to compile, as does an event missing from STATIC_EVENTS.

/** `domain:name`: anything else is refused before it reaches `ipcMain`. */
const CHANNEL = /^[a-z][a-zA-Z]*:[a-z][a-zA-Z]*$/;

function named(channel: string): string {
  if (!CHANNEL.test(channel)) throw new Error(`Not a channel: ${channel}`);
  return channel;
}

const invoke = ((channel: string, ...args: unknown[]) =>
  ipcRenderer.invoke(named(channel), ...args)) as ChannelBridge['invoke'];

const send = ((channel: string, ...args: unknown[]) =>
  ipcRenderer.send(named(channel), ...args)) as ChannelBridge['send'];

/** The bridge method of an invoke channel. */
const call = <C extends InvokeChannel>(channel: C) =>
  ((...args: unknown[]) => ipcRenderer.invoke(channel, ...args)) as InvokeMethod<C>;

/** The bridge method of a fire-and-forget channel. */
const post = <C extends SendChannel>(channel: C) =>
  ((...args: unknown[]) => ipcRenderer.send(channel, ...args)) as SendMethod<C>;

const invokeMethods = {
  getAppVersion: call('app:getVersion'),
  secretStorage: call('app:secretStorage'),

  // Dialogs
  showOpenDialog: call('app:showOpenDialog'),
  clipboardReadText: call('app:clipboardReadText'),
  clipboardHasImage: call('app:clipboardHasImage'),
  openInEditor: call('app:openInEditor'),
  openInIDE: call('app:openInIDE'),
  detectAvailableIDEs: call('app:detectAvailableIDEs'),
  pickExecutable: call('app:pickExecutable'),

  getProjects: call('project:list'),
  saveProject: call('project:save'),
  deleteProject: call('project:delete'),
  archiveProject: call('project:archive'),
  restoreProject: call('project:restore'),

  getTasks: call('task:list'),

  // Task lifecycle (TaskService in main)
  createTask: call('task:create'),
  deleteTask: call('task:delete'),
  archiveTask: call('task:archive'),
  restoreTask: call('task:restore'),
  updateTask: call('task:update'),
  getBypassAvailability: call('claude:bypassAvailability'),
  getTaskMessageAddresses: call('task:messageAddresses'),
  getTaskLastActive: call('task:lastActive'),
  reorderTasks: call('task:reorder'),

  getGlobalTokenStats: call('tokenStats:getGlobal'),

  // Claude auto-memory
  memoryGet: call('memory:get'),
  memoryOpenDir: call('memory:openDir'),
  memoryDelete: call('memory:delete'),
  memoryNewCounts: call('memory:newCounts'),
  memoryMarkSeen: call('memory:markSeen'),

  // The task sidebar's Agent tab
  agentScratchpad: call('agent:scratchpad'),

  ptyStartDirect: call('pty:startDirect'),
  ptyTrustWorkspace: call('pty:trustWorkspace'),
  ptyStart: call('pty:start'),
  ptyKill: call('pty:kill'),
  ptyStopSession: call('pty:stopSession'),
  ptyRestartSession: call('pty:restartSession'),
  ptyListForTask: call('pty:listForTask'),

  // Drawer tabs (per-task tab state owned by main)
  drawerTabsList: call('drawerTabs:list'),
  drawerTabsGetActive: call('drawerTabs:getActive'),
  drawerTabsAdd: call('drawerTabs:add'),
  drawerTabsEnsureShell: call('drawerTabs:ensureShell'),
  drawerTabsClose: call('drawerTabs:close'),
  drawerTabsSetActive: call('drawerTabs:setActive'),

  requestWizard: call('wizard:requestStart'),
  wizardCompleted: call('wizard:completed'),

  ptyRemoteControlEnable: call('pty:enableRemoteControl'),
  ptyRemoteControlGetAllStates: call('pty:getRemoteControlStates'),

  // The first read of an event that carries whole state
  eventSnapshot: call('events:snapshot'),

  ptyGetSnapshot: call('pty:getSnapshot'),
  ptyClearSnapshot: call('pty:clearSnapshot'),

  getControlInfo: call('app:getControlInfo'),
  getClaudeAttribution: call('claude:getAttribution'),

  githubCheckAvailable: call('github:checkAvailable'),
  githubSearchIssues: call('github:searchIssues'),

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

  adoCheckConfigured: call('ado:checkConfigured'),
  adoAzTenant: call('ado:azTenant'),
  adoTestConnection: call('ado:testConnection'),
  adoSaveConfig: call('ado:saveConfig'),
  adoGetConfig: call('ado:getConfig'),
  adoRemoveConfig: call('ado:removeConfig'),
  adoConnectionsWritable: call('ado:connectionsWritable'),
  adoSearchWorkItems: call('ado:searchWorkItems'),

  // Git detection
  detectGit: call('git:detect'),
  gitInit: call('git:init'),
  detectClaude: call('claude:detect'),

  // Workspace config (.dash/config.json)
  readWorkspaceConfig: call('workspaceConfig:read'),
  writeWorkspaceConfig: call('workspaceConfig:write'),
  readLocalTaskDefaults: call('workspaceConfig:readLocal'),
  writeLocalTaskDefaults: call('workspaceConfig:writeLocal'),
  slashCommandsList: call('claude:listSlashCommands'),
  agentsList: call('claude:listAgents'),

  // Project sources (clone / empty / scaffold)
  projectInspectPath: call('project:inspectPath'),
  projectClone: call('project:clone'),
  projectCreateEmpty: call('project:createEmpty'),

  gitGetStatus: call('git:getStatus'),
  gitGetUpstreamCommits: call('git:getUpstreamCommits'),
  gitIndex: call('git:index'),
  gitDiscardFiles: call('git:discardFiles'),
  gitignoreAdd: call('git:gitignoreAdd'),
  gitCommitStart: call('git:commitStart'),
  gitCommitCancel: call('git:commitCancel'),
  gitPush: call('git:push'),
  gitRemoteBranchExists: call('git:remoteBranchExists'),
  gitCurrentBranch: call('git:currentBranch'),

  gitListBranches: call('git:listBranches'),
  gitListKnownBranches: call('git:listKnownBranches'),

  gitGetCommitGraph: call('git:getCommitGraph'),
  gitGetCommitDetail: call('git:getCommitDetail'),
  gitCommitLinks: call('git:commitLinks'),

  // What main watches while the page holds it
  watchHold: call('watch:hold'),
  watchRelease: call('watch:release'),

  // Diff editor
  editorReadWorking: call('editor:readWorking'),
  editorReadCommit: call('editor:readCommit'),
  editorWriteWorking: call('editor:writeWorking'),
  editorListCommits: call('editor:listCommits'),
  editorListFilesInCommit: call('editor:listFilesInCommit'),
  editorListRepoFiles: call('editor:listRepoFiles'),
  editorListDir: call('editor:listDir'),
  editorReadImages: call('editor:readImages'),
  editorReadAgainstBase: call('editor:readAgainstBase'),
  editorBlame: call('editor:blame'),

  // Diff editor comments
  diffCommentsList: call('diffComments:list'),
  diffCommentsUpsert: call('diffComments:upsert'),
  diffCommentsMove: call('diffComments:move'),
  diffCommentsDelete: call('diffComments:delete'),
  diffCommentsPruneForTask: call('diffComments:pruneForTask'),

  // Sessions under Claude Code's supervisor
  sessionAttach: call('session:attach'),
  sessionStop: call('session:stop'),
  sessionRemove: call('session:remove'),
  sessionAdopt: call('session:adopt'),

  telemetryCapture: call('telemetry:capture'),
  telemetryException: call('telemetry:exception'),
  telemetryGetStatus: call('telemetry:getStatus'),
  telemetrySetEnabled: call('telemetry:setEnabled'),

  autoUpdateCheck: call('autoUpdate:check'),
  autoUpdateQuitAndInstall: call('autoUpdate:quitAndInstall'),
  autoUpdateGetEnabled: call('autoUpdate:getEnabled'),
  autoUpdateSetEnabled: call('autoUpdate:setEnabled'),

  // Claude Code update: live sessions on an older CLI
  claudeUpdateRestart: call('claudeUpdate:restart'),
  claudeUpdateCancel: call('claudeUpdate:cancel'),
  systemHealthHistory: call('systemHealth:history'),

  portsList: call('ports:list'),
  portsRefresh: call('ports:refresh'),
  portsLivenessGet: call('ports:getLiveness'),
  portsOpenUrl: call('ports:openUrl'),
  portsServiceRun: call('service:run'),
  portsServiceStatus: call('service:status'),
  portsServiceReleaseTab: call('service:releaseTab'),

  linksOpen: call('links:open'),
  linksConfirm: call('links:confirm'),

  // Language servers (contract: src/main/ipc/lspIpc.ts)
  lspOpen: call('lsp:open'),
  lspRequest: call('lsp:request'),
  lspStatus: call('lsp:status'),
} satisfies InvokeBridge;

const sendMethods = {
  clipboardWriteText: post('app:clipboardWriteText'),
  showItemInFolder: post('app:showItemInFolder'),
  setMenu: post('app:setMenu'),
  closeWindow: post('app:closeWindow'),
  ptyInput: post('pty:input'),
  ptyResize: post('pty:resize'),
  wizardMessage: post('wizard:message'),
  answerOrchestratorAccess: post('app:orchestratorAccessAnswer'),
  pushSettings: post('settings:push'),
  scaffoldStart: post('scaffold:start'),
  lspChange: post('lsp:change'),
  lspClose: post('lsp:close'),
  lspCancel: post('lsp:cancel'),
  devMemoryReport: post('devMemory:report'),
  devMemoryEvent: post('devMemory:event'),
} satisfies SendBridge;

// ── Events (main → renderer) ────────────────────────────────────────────────

/** Every static channel main sends; `on` refuses any other. */
const STATIC_EVENTS = [
  'agent:scratchpadChanged',
  'app:focusTask',
  'app:openPr',
  'app:orchestratorAccessRequest',
  'app:orchestratorAccessRequestEnded',
  'app:runCommand',
  'app:showFile',
  'app:toast',
  'autoUpdate:status',
  'claude:billing',
  'claudeUpdate:state',
  'devMemory:requestReport',
  'diffComments:changed',
  'drawerTabs:changed',
  'editor:treeChanged',
  'git:commitEvent',
  'git:statusChanged',
  'links:incoming',
  'lsp:diagnostics',
  'lsp:statusChanged',
  'memory:changed',
  'memory:newCount',
  'ports:configChanged',
  'ports:liveness',
  'ports:restartRequested',
  'project:changed',
  'pty:activity',
  'pty:remoteControlChanged',
  'pty:statusLine',
  'scaffold:exit',
  'service:changed',
  'service:focusTab',
  'session:list',
  'systemHealth:alert',
  'systemHealth:snapshot',
  'task:changed',
  'task:noticeHeld',
  'tokenStats:totals',
  'usage:limit',
  'wizard:dismiss',
  'wizard:migrated',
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

/** Answered here, without asking main (`LocalBridge`, src/types/electron-api.d.ts). */
const local = {
  getHomeDir: () => process.env.HOME ?? process.env.USERPROFILE ?? '',
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
};

contextBridge.exposeInMainWorld('electronAPI', {
  ...invokeMethods,
  ...sendMethods,
  ...local,
  invoke,
  send,
  on,
});
