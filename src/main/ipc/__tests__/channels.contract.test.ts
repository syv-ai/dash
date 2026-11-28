import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// The IPC channel set, pinned before it is typed (plan 0.7, P4). The preload
// runs against a recording ipcRenderer; every handler registers against a
// recording ipcMain. Every channel the renderer invokes or sends must have a
// handler, and the three sets are snapshotted, so a channel that appears,
// disappears or is renamed shows in review.

const rec = vi.hoisted(() => ({
  invoked: new Set<string>(),
  sent: new Set<string>(),
  listened: new Set<string>(),
  handled: new Set<string>(),
  mainOn: new Set<string>(),
  exposed: {} as Record<string, unknown>,
  userData: '',
}));

vi.mock('electron', () => {
  // Anything the services touch at load time: a callable, constructible stub
  // whose every property is another stub.
  const stub: unknown = new Proxy(function () {}, {
    get: (_t, key) => (key === 'then' ? undefined : key === Symbol.toPrimitive ? () => '' : stub),
    apply: () => stub,
    construct: () => stub as object,
  });
  const ipcRenderer = {
    invoke: (channel: string) => {
      rec.invoked.add(channel);
      return Promise.resolve();
    },
    send: (channel: string) => rec.sent.add(channel),
    on: (channel: string) => rec.listened.add(channel),
    removeListener: () => undefined,
    removeAllListeners: () => undefined,
  };
  const ipcMain = {
    handle: (channel: string) => rec.handled.add(channel),
    on: (channel: string) => rec.mainOn.add(channel),
    removeHandler: () => undefined,
    removeListener: () => undefined,
  };
  const app = new Proxy(
    {
      getPath: () => rec.userData,
      getAppPath: () => rec.userData,
      getVersion: () => '0.0.0',
      getName: () => 'Dash',
      isPackaged: false,
      on: () => app,
      once: () => app,
      whenReady: () => Promise.resolve(),
    } as Record<string | symbol, unknown>,
    { get: (t, key) => (key in t ? t[key] : stub) },
  );
  const known: Record<string | symbol, unknown> = {
    ipcRenderer,
    ipcMain,
    app,
    contextBridge: {
      exposeInMainWorld: (key: string, api: unknown) => {
        rec.exposed[key] = api;
      },
    },
    webUtils: { getPathForFile: () => '' },
    BrowserWindow: Object.assign(function () {}, {
      getAllWindows: () => [],
      getFocusedWindow: () => null,
      fromWebContents: () => null,
    }),
  };
  const others = [
    'Menu',
    'Notification',
    'Tray',
    'clipboard',
    'dialog',
    'globalShortcut',
    'nativeImage',
    'nativeTheme',
    'net',
    'powerMonitor',
    'protocol',
    'safeStorage',
    'screen',
    'session',
    'shell',
    'systemPreferences',
    'utilityProcess',
    'webContents',
  ];
  const mod = { ...known, ...Object.fromEntries(others.map((k) => [k, stub])) };
  return { ...mod, default: mod };
});

/** Every function the preload exposes, called once with placeholder arguments. */
async function runPreload() {
  await import('../../preload');
  const api = rec.exposed.electronAPI as Record<string, unknown>;
  const threw: string[] = [];
  for (const [name, fn] of Object.entries(api)) {
    // `on` takes a channel, not placeholders: it has its own tests below.
    if (typeof fn !== 'function' || name === 'on') continue;
    try {
      const result = (fn as (...a: unknown[]) => unknown)('<id>', '<id>', '<id>');
      if (result instanceof Promise) await result;
    } catch {
      threw.push(name);
    }
  }
  return threw;
}

/** Every main-process registration: registerAllIpc plus the ones main.ts and the control API make. */
async function registerMain() {
  // As main.ts does first: some registrations open their store (a real
  // SQLite file under the temp userData).
  const { DatabaseService } = await import('@main/db');
  DatabaseService.initialize({
    hasGit: () => false,
    watches: { syncMemoryWatches: () => {}, syncGitPresenceWatches: () => {} },
  });
  const { registerAllIpc } = await import('../index');
  registerAllIpc({
    control: { setOrchestratorAccess: async () => {}, controlInfo: () => new Promise(() => {}) },
  });
  const { registerWizardIpc } = await import('../wizardIpc');
  registerWizardIpc({ getMainWindow: () => null });
  const { registerServicesIpc } = await import('../servicesIpc');
  registerServicesIpc();
  // control/accessPrompt.ts listens for its answer only while a prompt is
  // open; its channel name comes from there, so a rename on one side fails here.
  const { ACCESS_ANSWER_CHANNEL } = await import('../../control/accessPrompt');
  rec.mainOn.add(ACCESS_ANSWER_CHANNEL);
}

// Handlers nobody in the renderer invokes today. Listed, not ignored: a new
// one has to be added here on purpose.
const UNUSED: string[] = [];

const sorted = (s: Set<string>) => [...s].sort();

describe('IPC channel set', () => {
  let threw: string[];

  beforeAll(async () => {
    rec.userData = mkdtempSync(join(tmpdir(), 'dash-ipc-'));
    threw = await runPreload();
    await registerMain();
  }, 60_000);

  afterAll(() => rmSync(rec.userData, { recursive: true, force: true }));

  it('calls every preload function without a throw', () => {
    expect(threw).toEqual([]);
  });

  it('has a handler for every channel the renderer invokes', () => {
    expect(sorted(rec.invoked).filter((c) => !rec.handled.has(c))).toEqual([]);
  });

  it('has a listener for every channel the renderer sends', () => {
    expect(sorted(rec.sent).filter((c) => !rec.mainOn.has(c))).toEqual([]);
  });

  it('lists every handler nobody invokes', () => {
    expect(sorted(rec.handled).filter((c) => !rec.invoked.has(c))).toEqual(UNUSED);
  });

  it('subscribes through on to a channel main sends, and unsubscribes', () => {
    const { on } = rec.exposed.electronAPI as {
      on: (channel: string, handler: () => void) => () => void;
    };
    expect(typeof on('tasks:changed', () => {})).toBe('function');
    expect(typeof on('pty:data:<id>', () => {})).toBe('function');
  });

  it('refuses through on a channel main never sends', () => {
    const { on } = rec.exposed.electronAPI as {
      on: (channel: string, handler: () => void) => () => void;
    };
    expect(() => on('db:getProjects', () => {})).toThrow('Not a channel main sends');
    expect(() => on('pty:nope:t1', () => {})).toThrow('Not a channel main sends');
  });

  it('pins the invoke, send and event channel sets', () => {
    expect({
      invoke: sorted(rec.invoked),
      send: sorted(rec.sent),
      events: sorted(rec.listened),
    }).toMatchInlineSnapshot(`
      {
        "events": [
          "agent:scratchpadChanged",
          "app:beforeQuit",
          "app:focusTask",
          "app:openPr",
          "app:orchestratorAccessRequest",
          "app:orchestratorAccessRequestEnded",
          "app:showFile",
          "app:toast",
          "autoUpdate:status",
          "claudeUpdate:state",
          "diffComments:changed",
          "drawerTabs:changed",
          "editor:treeChanged",
          "git:commitEvent",
          "git:fileChanged",
          "lsp:diagnostics",
          "lsp:status",
          "memory:changed",
          "memory:newCount",
          "ports:configChanged",
          "ports:liveness",
          "ports:restart-task",
          "ports:service:changed",
          "ports:service:focusTab",
          "ports:tui:migrated",
          "projects:changed",
          "pty:activity",
          "pty:data:<id>",
          "pty:exit:<id>",
          "pty:statusLine",
          "pty:usageLimit",
          "rc:stateChanged",
          "scaffold:data",
          "scaffold:exit",
          "session:list",
          "systemHealth:alert",
          "systemHealth:snapshot",
          "tasks:changed",
          "tasks:noticeHeld",
          "tokenStats:updated",
          "wizard:dismiss",
          "wizard:show",
        ],
        "invoke": [
          "ado:check-configured",
          "ado:get-config",
          "ado:get-work-item",
          "ado:post-branch-comment",
          "ado:remove-config",
          "ado:save-config",
          "ado:search-work-items",
          "ado:test-connection",
          "agent:scratchpad",
          "agent:unwatchScratchpad",
          "agent:watchScratchpad",
          "agents:list",
          "app:clipboardHasImage",
          "app:clipboardReadText",
          "app:detectAvailableIDEs",
          "app:detectClaude",
          "app:detectGit",
          "app:getClaudeAttribution",
          "app:getControlInfo",
          "app:getVersion",
          "app:openExternal",
          "app:openInEditor",
          "app:openInIDE",
          "app:pickExecutable",
          "app:showOpenDialog",
          "autoUpdate:check",
          "autoUpdate:download",
          "autoUpdate:getEnabled",
          "autoUpdate:getStatus",
          "autoUpdate:quitAndInstall",
          "autoUpdate:setEnabled",
          "claude:bypassAvailability",
          "claudeUpdate:cancel",
          "claudeUpdate:getState",
          "claudeUpdate:restart",
          "db:archiveProject",
          "db:deleteProject",
          "db:getConversations",
          "db:getOrCreateDefaultConversation",
          "db:getProjects",
          "db:getTasks",
          "db:reorderTasks",
          "db:restoreProject",
          "db:saveProject",
          "db:saveTask",
          "diffComments:delete",
          "diffComments:list",
          "diffComments:pruneForTask",
          "diffComments:upsert",
          "drawerTabs:add",
          "drawerTabs:bulkUpsert",
          "drawerTabs:close",
          "drawerTabs:getActive",
          "drawerTabs:list",
          "drawerTabs:setActive",
          "drawerTabs:subscribe",
          "drawerTabs:unsubscribe",
          "editor:blame",
          "editor:listCommits",
          "editor:listDir",
          "editor:listFilesInCommit",
          "editor:listRepoFiles",
          "editor:readAgainstBase",
          "editor:readCommit",
          "editor:readImages",
          "editor:readWorking",
          "editor:unwatchTree",
          "editor:watchTree",
          "editor:writeWorking",
          "git:checkoutBranch",
          "git:clone",
          "git:commit",
          "git:commitCancel",
          "git:commitLinks",
          "git:commitStart",
          "git:currentBranch",
          "git:discardFiles",
          "git:getCommitDetail",
          "git:getCommitGraph",
          "git:getDiff",
          "git:getDiffUntracked",
          "git:getStatus",
          "git:getUpstreamCommits",
          "git:gitignoreAdd",
          "git:init",
          "git:listBranches",
          "git:push",
          "git:remoteBranchExists",
          "git:stageAll",
          "git:stageFiles",
          "git:unstageAll",
          "git:unstageFiles",
          "git:unwatch",
          "git:updateBranchToRemote",
          "git:watch",
          "github:check-available",
          "github:get-issue",
          "github:post-branch-comment",
          "github:search-issues",
          "lsp:open",
          "lsp:request",
          "lsp:status",
          "memory:delete",
          "memory:get",
          "memory:markSeen",
          "memory:newCounts",
          "memory:openDir",
          "ports:detect",
          "ports:list",
          "ports:liveness:get",
          "ports:openUrl",
          "ports:refresh",
          "ports:service:logs",
          "ports:service:releaseTab",
          "ports:service:start",
          "ports:service:startAll",
          "ports:service:status",
          "ports:service:stop",
          "ports:service:stopAll",
          "ports:unwatch",
          "ports:watchConfig",
          "pr:details",
          "pr:forCheckout",
          "pr:listOpen",
          "pr:listProject",
          "pr:prepareBranch",
          "pr:writeCiReport",
          "prReview:checkout",
          "prReview:getSummary",
          "prReview:load",
          "prReview:react",
          "prReview:relevant",
          "prReview:reply",
          "prReview:replyGeneral",
          "prReview:setMode",
          "prReview:setResolved",
          "prReview:setSummary",
          "prReview:setViewed",
          "prReview:submit",
          "prReview:viewed",
          "project:clone",
          "project:createEmpty",
          "project:inspectPath",
          "project:listDir",
          "pty:activity:getAll",
          "pty:kill-await",
          "pty:listForTask",
          "pty:remoteControl:enable",
          "pty:remoteControl:getAllStates",
          "pty:restartSession",
          "pty:setInitialPrompt",
          "pty:snapshot:clear",
          "pty:snapshot:get",
          "pty:start",
          "pty:startCommand",
          "pty:startDirect",
          "pty:statusLine:getAll",
          "pty:stopSession",
          "pty:trustWorkspace",
          "pty:usageLimit:get",
          "pty:writeTaskContext",
          "session:adopt",
          "session:attach",
          "session:list",
          "session:remove",
          "session:stop",
          "slashCommands:list",
          "systemHealth:history",
          "task:archive",
          "task:create",
          "task:delete",
          "task:lastActive",
          "task:messageAddresses",
          "task:restore",
          "task:setDashAccess",
          "task:setFavorite",
          "task:setLaunchOptions",
          "task:setProtected",
          "telemetry:capture",
          "telemetry:exception",
          "telemetry:getStatus",
          "telemetry:setEnabled",
          "tokenStats:getGlobal",
          "tokenStats:getProject",
          "wizard:active",
          "wizard:completed",
          "wizard:requestStart",
          "workspaceConfig:read",
          "workspaceConfig:readLocal",
          "workspaceConfig:write",
          "workspaceConfig:writeLocal",
          "worktree:migrate",
          "worktree:migrationPlan",
        ],
        "send": [
          "app:clipboardWriteText",
          "app:orchestratorAccessAnswer",
          "app:setClaudeEnvVars",
          "app:setCommitAttribution",
          "app:setDefaultEffort",
          "app:setDesktopNotification",
          "app:setIsDark",
          "app:setOrchestratorAccess",
          "app:setStopSessionsOnQuit",
          "app:setSyncShellEnv",
          "app:setThemeSource",
          "app:showItemInFolder",
          "lsp:cancel",
          "lsp:change",
          "lsp:close",
          "pty:input",
          "pty:kill",
          "pty:resize",
          "pty:snapshot:save",
          "scaffold:input",
          "scaffold:kill",
          "scaffold:resize",
          "scaffold:start",
          "systemHealth:configure",
          "systemHealth:live",
          "wizard:message",
        ],
      }
    `);
  });
});
