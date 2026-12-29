import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { MainEvent, MainEvents } from '@shared/ipc';
import { contract } from '@shared/ipc/contracts';

// The IPC channel set and its names (src/main/CLAUDE.md). Every contract
// channel (`shared/ipc/contracts`, read at run time) goes through the preload's
// `invoke`/`send` to a recording ipcRenderer, and every handler registers
// against a recording ipcMain: the two sets must be the contract's, an invoke
// channel registered exactly once (Electron throws on a second), and both are
// snapshotted, so a channel that appears, disappears or is renamed shows in
// review. The events main sends are typed by MainEvents, and the preload fails
// to compile when its list leaves one out; event names are read from source,
// as types leave nothing at run time.

const rec = vi.hoisted(() => ({
  invoked: new Set<string>(),
  sent: new Set<string>(),
  handled: new Set<string>(),
  handledTwice: new Set<string>(),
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
    on: () => undefined,
    removeListener: () => undefined,
    removeAllListeners: () => undefined,
  };
  const ipcMain = {
    handle: (channel: string) => {
      if (rec.handled.has(channel)) rec.handledTwice.add(channel);
      rec.handled.add(channel);
    },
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

/** The contract's channels of one kind. */
const contractChannels = (kind: 'invoke' | 'send') =>
  Object.entries(contract)
    .filter(([, def]) => (def as { kind: string }).kind === kind)
    .map(([channel]) => channel);

/** Every contract channel through the preload's `invoke`/`send`; the ones that threw. */
async function runPreload() {
  vi.stubGlobal('window', new EventTarget());
  await import('../../preload');
  vi.unstubAllGlobals();
  const api = rec.exposed.electronAPI as Record<string, (...a: unknown[]) => unknown>;
  const threw: string[] = [];
  for (const kind of ['invoke', 'send'] as const) {
    for (const channel of contractChannels(kind)) {
      try {
        await api[kind]!(channel);
      } catch {
        threw.push(channel);
      }
    }
  }
  return threw;
}

/** Every main-process registration, a dev run's included: registerAllIpc. */
async function registerMain() {
  // As main.ts does first: some registrations open their store (a real
  // SQLite file under the temp userData).
  const { databaseService } = await import('@main/db');
  databaseService.initialize({
    hasGit: () => false,
    watches: { syncMemoryWatches: () => {}, syncGitPresenceWatches: () => {} },
  });
  const { registerAllIpc } = await import('../index');
  registerAllIpc({
    control: {
      setOrchestratorAccess: async () => {},
      setOrchestratorEnabled: async () => {},
      controlInfo: () => new Promise(() => {}),
      answerOrchestratorAccess: async () => {},
    },
    links: {
      open: async () => ({ status: 'opened' }),
      confirm: async () => ({ status: 'opened' }),
      openWeb: async () => {},
      setSettings: () => {},
    },
    menu: { setAppMenu: () => {} },
    conversations: { reopenAll: () => {} },
  });
}

/** Every channel's domain: the noun the renderer sees. */
const DOMAINS = [
  'accounts',
  'ado',
  'agent',
  'app',
  'autoUpdate',
  'claude',
  'claudeUpdate',
  'conversation',
  'devMemory',
  'diffComments',
  'drawerTabs',
  'editor',
  'events',
  'git',
  'github',
  'issue',
  'levels',
  'links',
  'lsp',
  'memory',
  'ports',
  'pr',
  'prReview',
  'project',
  'pty',
  'scaffold',
  'service',
  'session',
  'settings',
  'systemHealth',
  'task',
  'telemetry',
  'tokenStats',
  'usage',
  'watch',
  'wizard',
  'workspaceConfig',
];

/** `domain:name`, two camelCase segments. */
const CHANNEL_NAME = /^[a-z][a-zA-Z]*:[a-z][a-zA-Z]*$/;

/** The "re-read" events: a name that ends in `Changed` (or is `<domain>:changed`). */
type ChangedEvent = Extract<MainEvent, `${string}Changed` | `${string}:changed`>;

// Each one carries an object, never a bare id, an array or nothing, so a field
// can join it later without a change at every subscriber; the type-check fails
// on one that doesn't.
({}) as Record<ChangedEvent, true> satisfies {
  [K in ChangedEvent]: MainEvents[K] extends readonly unknown[]
    ? never
    : MainEvents[K] extends object
      ? true
      : never;
};

const SHARED_IPC = join(__dirname, '../../../shared/ipc');

/** The quoted keys of an interface or object in a file, read from its source. */
const keysOf = (file: string) =>
  [...readFileSync(file, 'utf8').matchAll(/^ {2}'([^']+)':/gm)].map((match) => match[1]!);

/** Each `shared/ipc/contracts/<domain>.ts` file's channels, by domain. */
const contractFiles = () =>
  readdirSync(join(SHARED_IPC, 'contracts'))
    .filter(
      (file) => file.endsWith('.ts') && !['define.ts', 'index.ts', 'schemas.ts'].includes(file),
    )
    .map((file) => ({
      domain: basename(file, '.ts'),
      channels: keysOf(join(SHARED_IPC, 'contracts', file)),
    }));

const domainOf = (channel: string) => channel.split(':')[0]!;

const MAIN_IPC = join(__dirname, '..');

/** The contract's channels of one domain. */
const ofDomain = (domain: string) => Object.keys(contract).filter((c) => domainOf(c) === domain);

/** Each `main/ipc/<domain>Ipc.ts` module's registered channels: every channel of a contract it implements (`implement(<d>Contract`). */
const handlerModules = () =>
  readdirSync(MAIN_IPC)
    .filter((file) => file.endsWith('Ipc.ts') && file !== 'instrumentIpc.ts')
    .map((file) => {
      const source = readFileSync(join(MAIN_IPC, file), 'utf8');
      const implemented = [...source.matchAll(/(?<![.\w])implement\(\s*(\w+)Contract\b/g)];
      return {
        domain: basename(file, 'Ipc.ts'),
        channels: implemented.flatMap((match) => ofDomain(match[1]!)),
      };
    });

const RENDERER = join(__dirname, '../../../renderer');

/** The renderer's source, tests left out, in one string. */
const rendererSource = (): string =>
  readdirSync(RENDERER, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file) && !file.includes('__tests__'))
    .map((file) => readFileSync(join(RENDERER, file), 'utf8'))
    .join('\n');

// Channels the renderer never names today. Listed, not ignored: a new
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

  afterAll(async () => {
    // Windows deletes no open file.
    (await import('@main/db')).databaseService.close();
    rmSync(rec.userData, { recursive: true, force: true });
  });

  it('passes every contract channel through the preload', () => {
    expect(threw).toEqual([]);
    expect(sorted(rec.invoked)).toEqual(contractChannels('invoke').sort());
    expect(sorted(rec.sent)).toEqual(contractChannels('send').sort());
  });

  it("registers exactly the contract's channels, each invoke once", () => {
    expect(sorted(rec.handled)).toEqual(contractChannels('invoke').sort());
    expect(sorted(rec.mainOn)).toEqual(contractChannels('send').sort());
    expect(sorted(rec.handledTwice)).toEqual([]);
  });

  it('refuses through invoke and send a name that is not domain:name', () => {
    const api = rec.exposed.electronAPI as Record<string, (channel: string) => unknown>;
    expect(() => api.invoke!('pty:data:t1')).toThrow('Not a channel');
    expect(() => api.send!('nope')).toThrow('Not a channel');
  });

  it('lists every channel the renderer never names', () => {
    // Every channel is invoked or sent above by construction: the renderer naming it is the use.
    const source = rendererSource();
    const unused = Object.keys(contract)
      .filter((c) => !source.includes(`'${c}'`))
      .sort();
    expect(unused).toEqual(UNUSED);
  });

  it('subscribes through on to a channel main sends, and unsubscribes', () => {
    const { on } = rec.exposed.electronAPI as {
      on: (channel: string, handler: () => void) => () => void;
    };
    expect(typeof on('task:changed', () => {})).toBe('function');
    expect(typeof on('pty:data:<id>', () => {})).toBe('function');
  });

  it('refuses through on a channel main never sends', () => {
    const { on } = rec.exposed.electronAPI as {
      on: (channel: string, handler: () => void) => () => void;
    };
    expect(() => on('project:list', () => {})).toThrow('Not a channel main sends');
    expect(() => on('pty:nope:t1', () => {})).toThrow('Not a channel main sends');
  });

  it('names every invoke and send channel domain:name, in a known domain', () => {
    const misnamed = Object.keys(contract).filter(
      (c) => !CHANNEL_NAME.test(c) || !DOMAINS.includes(domainOf(c)),
    );
    expect(misnamed).toEqual([]);
  });

  it("declares each channel in its domain's contract file", () => {
    const contracts = contractFiles();
    const stray = contracts.flatMap(({ domain, channels }) =>
      channels.filter((c) => domainOf(c) !== domain).map((c) => `${c} in contracts/${domain}.ts`),
    );
    expect(stray).toEqual([]);
    expect(contracts.flatMap(({ channels }) => channels).sort()).toEqual(
      Object.keys(contract).sort(),
    );
  });

  it("registers each channel in its domain's handler module", () => {
    const modules = handlerModules();
    const stray = modules.flatMap(({ domain, channels }) =>
      channels.filter((c) => domainOf(c) !== domain).map((c) => `${c} in ${domain}Ipc.ts`),
    );
    expect(stray).toEqual([]);
    const registered = new Set([...rec.handled, ...rec.mainOn]);
    expect(modules.flatMap(({ channels }) => channels).sort()).toEqual(sorted(registered));
  });

  it('names no invoke and send alike', () => {
    expect(sorted(rec.invoked).filter((c) => rec.sent.has(c))).toEqual([]);
  });

  it('names every event domain:name, in a known domain, and no event as an invoke or send', () => {
    const events = keysOf(join(SHARED_IPC, 'events.ts'));
    const calls = new Set([...rec.invoked, ...rec.sent]);
    const breaking = events.filter(
      (c) => !CHANNEL_NAME.test(c) || !DOMAINS.includes(domainOf(c)) || calls.has(c),
    );
    expect(breaking).toEqual([]);
  });

  it('lists only domains a channel uses', () => {
    const events = keysOf(join(SHARED_IPC, 'events.ts'));
    const used = new Set([...rec.invoked, ...rec.sent, ...events].map(domainOf));
    expect(DOMAINS.filter((d) => !used.has(d))).toEqual([]);
  });

  it('pins the invoke and send channel sets', () => {
    expect({
      invoke: sorted(rec.invoked),
      send: sorted(rec.sent),
    }).toMatchInlineSnapshot(`
      {
        "invoke": [
          "accounts:add",
          "accounts:countTasks",
          "accounts:list",
          "accounts:readSignIn",
          "accounts:remove",
          "accounts:rename",
          "accounts:showFolder",
          "accounts:startSignIn",
          "ado:azTenant",
          "ado:checkConfigured",
          "ado:connectionsWritable",
          "ado:getConfig",
          "ado:removeConfig",
          "ado:saveConfig",
          "ado:searchWorkItems",
          "ado:testConnection",
          "agent:scratchpad",
          "agent:searchScratchpad",
          "app:clipboardHasImage",
          "app:clipboardReadText",
          "app:clipboardSaveImage",
          "app:detectAvailableIDEs",
          "app:getControlInfo",
          "app:getVersion",
          "app:openInEditor",
          "app:openInIDE",
          "app:pickExecutable",
          "app:pickFiles",
          "app:secretStorage",
          "app:showOpenDialog",
          "autoUpdate:check",
          "autoUpdate:getEnabled",
          "autoUpdate:quitAndInstall",
          "autoUpdate:setEnabled",
          "claude:bypassAvailability",
          "claude:detect",
          "claude:getAttribution",
          "claude:listAgents",
          "claude:listSlashCommands",
          "claudeUpdate:cancel",
          "claudeUpdate:restart",
          "conversation:act",
          "conversation:artifactTitle",
          "conversation:artifacts",
          "conversation:copyToCome",
          "conversation:cycleMode",
          "conversation:detachArtifact",
          "conversation:history",
          "conversation:interrupt",
          "conversation:names",
          "conversation:pressInPane",
          "conversation:read",
          "conversation:reopen",
          "conversation:send",
          "conversation:showRunning",
          "conversation:takeBack",
          "conversation:taskOfSession",
          "diffComments:delete",
          "diffComments:list",
          "diffComments:move",
          "diffComments:pruneForTask",
          "diffComments:upsert",
          "drawerTabs:add",
          "drawerTabs:close",
          "drawerTabs:ensureShell",
          "drawerTabs:getActive",
          "drawerTabs:list",
          "drawerTabs:setActive",
          "editor:blame",
          "editor:listCommits",
          "editor:listDir",
          "editor:listFilesInCommit",
          "editor:listRepoFiles",
          "editor:locateFile",
          "editor:readAgainstBase",
          "editor:readCommit",
          "editor:readImages",
          "editor:readWorking",
          "editor:searchCommits",
          "editor:searchFiles",
          "editor:servePage",
          "editor:writeWorking",
          "events:snapshot",
          "git:commitCancel",
          "git:commitLinks",
          "git:commitStart",
          "git:currentBranch",
          "git:detect",
          "git:discardFiles",
          "git:getCommitDetail",
          "git:getCommitGraph",
          "git:getStatus",
          "git:getUpstreamCommits",
          "git:gitignoreAdd",
          "git:index",
          "git:init",
          "git:listBranches",
          "git:listKnownBranches",
          "git:push",
          "git:remoteBranchExists",
          "github:checkAvailable",
          "github:searchIssues",
          "issue:filterOptions",
          "issue:get",
          "issue:link",
          "issue:list",
          "levels:get",
          "levels:set",
          "links:confirm",
          "links:open",
          "lsp:open",
          "lsp:request",
          "lsp:status",
          "memory:delete",
          "memory:get",
          "memory:markSeen",
          "memory:newCounts",
          "memory:openDir",
          "ports:getLiveness",
          "ports:list",
          "ports:openUrl",
          "ports:refresh",
          "pr:details",
          "pr:forCheckout",
          "pr:listOpen",
          "pr:listProject",
          "pr:prepareBranch",
          "pr:unlink",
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
          "project:archive",
          "project:clone",
          "project:createEmpty",
          "project:delete",
          "project:inspectPath",
          "project:list",
          "project:restore",
          "project:save",
          "pty:clearSnapshot",
          "pty:disableRemoteControl",
          "pty:enableRemoteControl",
          "pty:getRemoteControlStates",
          "pty:getSnapshot",
          "pty:kill",
          "pty:listForTask",
          "pty:restartSession",
          "pty:start",
          "pty:startDirect",
          "pty:stopSession",
          "pty:trustWorkspace",
          "service:releaseTab",
          "service:run",
          "service:status",
          "session:adopt",
          "session:attach",
          "session:remove",
          "session:stop",
          "systemHealth:history",
          "systemHealth:stopProcess",
          "task:archive",
          "task:create",
          "task:delete",
          "task:dropPendingPrompt",
          "task:invocation",
          "task:lastActive",
          "task:list",
          "task:messageAddresses",
          "task:moveConversation",
          "task:orchestrator",
          "task:reorder",
          "task:restore",
          "task:update",
          "telemetry:capture",
          "telemetry:exception",
          "telemetry:getStatus",
          "telemetry:setEnabled",
          "tokenStats:getGlobal",
          "usage:readDrivers",
          "usage:readHistory",
          "watch:hold",
          "watch:release",
          "wizard:completed",
          "wizard:requestStart",
          "workspaceConfig:read",
          "workspaceConfig:readLocal",
          "workspaceConfig:write",
          "workspaceConfig:writeLocal",
        ],
        "send": [
          "app:clipboardWriteText",
          "app:closeWindow",
          "app:orchestratorAccessAnswer",
          "app:setFrameChords",
          "app:setMenu",
          "app:showItemInFolder",
          "devMemory:event",
          "devMemory:report",
          "editor:dropPage",
          "lsp:cancel",
          "lsp:change",
          "lsp:close",
          "pty:input",
          "pty:resize",
          "scaffold:start",
          "settings:push",
          "wizard:message",
        ],
      }
    `);
  });
});
