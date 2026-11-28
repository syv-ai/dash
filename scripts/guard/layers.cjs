// The layer table: which layer a file is in, and what each layer may import.
// The one owner of the boundary rules (plan A10). .dependency-cruiser.cjs is
// generated from it (toDepcruiseRules), the agent hook and the tests call
// classify/allowed, and the CLAUDE.md table is printed by `--markdown`.
//
// A layer's files are named by specs, relative to the repo root:
//   'src/x/'      a folder and everything under it
//   'src/x/*'     the files directly in a folder (and its __tests__/)
//   'src/x/name'  one module, with its tests (name.test.ts, __tests__/name.*.test.ts)
// `path` is where a layer ends up; `was` is where its files are today, before
// the P3/P6 moves, so one table holds throughout; a test whose name does not
// match its subject is listed by name. A file belongs to the layer
// with the most specific spec that matches it: a file spec beats a folder, a
// deeper folder beats a shallower one.
//
// `mayImport` lists the layers a layer may import besides itself; `idx(x)`
// allows only x's index.ts, `typeOnly(x)` only type imports. Anything not
// listed is forbidden. Targets under __tests__/ are left to `not-to-test`.

const idx = (layer) => ({ layer, index: true });
const typeOnly = (layer) => ({ layer, typeOnly: true });

// ── Main services (map §1.3). Tiers lowest first; a package may import the
// index of a package in a strictly lower tier.
const SERVICE_TIERS = [
  ['telemetry', 'legacy'],
  ['health', 'usage', 'editor', 'appUpdate'],
  ['git'],
  ['claude', 'claude/update'],
  ['memory', 'forge', 'projects', 'ports'],
  ['worktree'],
  ['session'],
  ['comments', 'review'],
  ['tasks'],
];

const S = 'src/main/services/';
const files = (dir, names) => names.map((n) => dir + n);
const SERVICE_WAS = {
  telemetry: files(S, [
    'TelemetryService',
    'telemetryBuckets',
    'telemetryScrub',
    'usageLedger',
    'errorThrottle',
    'globalErrorHandler',
  ]),
  legacy: files(S, ['legacyReserveCleanup', 'legacyRtkCleanup']),
  health: files(S, [
    'SystemHealthService',
    'healthHistory',
    'machineMemory',
    'memoryAlertState',
    'processTree',
  ]),
  usage: files(S, ['UsageLimitService', 'usageLimitState', 'limitEventLog']),
  editor: files(S, ['editorPaths', 'editorRoots', 'previewImages']),
  appUpdate: files(S, ['AutoUpdateService', 'autoUpdateState', 'autoUpdateTelemetry']),
  git: [
    ...files(S, [
      'GitService',
      'blameParser',
      'gitExclude',
      'gitPresenceWatch',
      'FileWatcherService',
      'WorkingTreeWatcher',
      'commitLinks',
      'preCommitParser',
      'projectGit',
      'cloneMethods',
    ]),
    'src/main/utils/gitPresence',
    ...files(`${S}__tests__/`, ['gitPorcelainV2', 'gitUpstream', 'gitWorktreeList']),
  ],
  claude: [
    ...files(S, [
      'claudeCli',
      'claudeEnv',
      'claudeBypassPolicy',
      'claudeSessionRegistry',
      'HookServer',
      'hookPayload',
      'hookSessionGuard',
      'hookSettingsMerge',
      'ptyHookSettings',
      'scratchpad',
      'ScratchpadService',
      'jobsWatcher',
      'SlashCommandService',
      'derivedEnv',
      'ContextUsageService',
      'TokenStatsService',
    ]),
    ...files('src/main/utils/', [
      'claudePaths',
      'claudePricing',
      'jsonlParser',
      'taskTokenAggregator',
    ]),
  ],
  'claude/update': files(S, ['ClaudeUpdateService', 'claudeUpdateController', 'claudeUpdatePlan']),
  memory: files(S, ['MemoryService', 'MemoryWatcher', 'memoryFiles', 'memoryBadge']),
  forge: files(S, [
    'GithubService',
    'githubPr',
    'AzureDevOpsService',
    'adoPr',
    'adoErrors',
    'adoCi',
    'ciReport',
    'ConnectionConfigService',
    'prRelevance',
    '__tests__/adoRequest',
  ]),
  projects: files(S, [
    'projectEvents',
    'projectSourcePaths',
    'ScaffoldService',
    'WorkspaceConfigService',
  ]),
  ports: files(S, [
    'PortAllocator',
    'PortLivenessService',
    'PortsConfigWatcher',
    'PortsHeuristic',
    'PortsSetupPrompt',
    'WorkspacePortsRuntime',
    'WorkspacePortsService',
    'ServiceRunner',
    '__tests__/exportPipeline',
  ]),
  worktree: files(S, [
    'WorktreeService',
    'WorktreeMigrationService',
    'worktreeMigrationPlan',
    'plainFolder',
    'FolderOccupiedError',
  ]),
  session: files(S, [
    'ptyManager',
    'ptyOutputBatcher',
    'ptyShellConfig',
    'hostTerminalEnv',
    'bannerFilter',
    'TerminalMirror',
    'TerminalSnapshotService',
    'ActivityMonitor',
    'activityTelemetry',
    'remoteControlService',
    'SupervisorService',
    'supervisorSession',
    'taskSettings',
    'taskSessions',
    'taskInbox',
    'transcriptReply',
    'DrawerTabsService',
    '__tests__/ptyKill',
  ]),
  comments: files(S, ['diffCommentsRepo', 'diffCommentEvents']),
  review: [
    `${S}prReview/`,
    ...files(S, ['prReviewSummariesRepo', 'prViewedFilesRepo', 'taskReviewModesRepo']),
  ],
  tasks: files(S, ['TaskService', 'taskEvents', 'focusTask', 'taskNotices']),
};

// ── Renderer features (map §2.2, §2.3). Same tier rule as the services.
const FEATURE_TIERS = [
  [
    'terminal',
    'files',
    'memory',
    'usage',
    'systemHealth',
    'claudeUpdate',
    'control',
    'ports',
    'agent',
  ],
  ['editor'],
  ['comments'],
  ['git'],
  ['review'],
  ['tasks', 'projects'],
  ['inspector', 'sidebar', 'notifications', 'settings'],
];

const R = 'src/renderer/';
const C = `${R}components/`;
const RI = `${C}rightInspector/`;
const FEATURE_WAS = {
  terminal: [
    `${C}terminal/`,
    `${R}terminal/`,
    `${C}RemoteControlModal`,
    ...files(`${R}utils/`, ['shellTabLabel', 'typeIntoTask']),
  ],
  files: [`${C}fileTree/`],
  memory: [`${C}memory/`],
  usage: [
    ...files(RI, ['UsageSection', 'usageDensity']),
    `${C}settings/UsageTab`,
    ...files(`${R}lib/`, ['pace', 'usageColor']),
    `${C}ui/TokenBadge`,
  ],
  systemHealth: [
    `${C}systemHealth/`,
    `${R}stores/systemHealthStore`,
    `${R}hooks/useSystemHealth`,
    ...files(`${R}lib/`, ['healthHistory', 'memoryWarning']),
  ],
  claudeUpdate: [`${C}claudeUpdate/`, `${R}utils/updateStatus`],
  control: [
    `${C}settings/OrchestratorAccessPrompt`,
    `${R}hooks/useControlInfo`,
    `${R}utils/copyMessageAddress`,
  ],
  ports: [
    `${C}ports/`,
    ...files(RI, ['PortsDrawer', 'PortsDrawerWrapper', 'PortsPanel', 'usePortsState']),
  ],
  agent: files(RI, ['AgentView', 'agentTab']),
  editor: [
    `${C}diffEditor/`,
    `${R}lsp/`,
    ...files(`${R}stores/`, ['editorTabsStore', 'editorsStore', 'lspStatusStore']),
    `${R}monaco-workers`,
    `${R}lib/openFileLink`,
  ],
  comments: [`${C}diffEditor/comments/`, `${R}stores/commentsStore`],
  git: [
    `${C}changes/`,
    `${C}commits/`,
    `${C}CommitGraph/`,
    `${RI}useUnpushedCommits`,
    `${R}stores/gitStore`,
  ],
  review: [
    `${C}review/`,
    `${C}diffEditor/prReview/`,
    ...files(`${R}stores/`, ['prReviewStore', 'projectPrsStore', 'prDetectionTargets']),
    `${R}hooks/useProjectPrs`,
    ...files(`${R}utils/`, ['fixCi', 'prOutcomes']),
    `${R}lib/prOutcomeTelemetry`,
    ...files(`${C}ui/`, ['PrBadge', 'prStatusColors', 'CheckStateIcon', 'ReactionChip']),
  ],
  tasks: [
    `${C}task/`,
    `${C}taskHeader/`,
    `${C}session/`,
    ...files(`${R}lib/`, ['protectedTask', 'idleTasks', 'modelName', 'autoSleep']),
    `${R}utils/agentPrompt`,
    `${R}hooks/useAutoSleep`,
    `${C}ui/MainRepoBadge`,
  ],
  projects: [
    `${C}project/`,
    `${C}newProject/`,
    `${C}vcs/`,
    `${R}hooks/usePreferredIde`,
    `${R}lib/openInIde`,
    `${C}ui/IdeIcon`,
  ],
  inspector: [`${RI}`],
  sidebar: [`${C}leftSidebar/`],
  notifications: [
    `${C}notifications/`,
    `${R}stores/taskToasts`,
    ...files(`${R}utils/`, ['billionToast', 'mergedPrNotices', 'prReviewNotices', 'releaseNotes']),
    `${R}hooks/useThresholdAlerts`,
  ],
  settings: [`${C}settings/`, `${R}hooks/useIsDark`, `${R}lib/theme`],
};

// ── Renderer cross-feature stores, lowest first.
const STATE_ORDER = ['settings', 'ui', 'runtime', 'projects'];
const STATE_WAS = {
  settings: files(`${R}stores/`, [
    'settingsStore',
    'settingsCodecs',
    'settingsKeys',
    'settingsMigrations',
  ]),
  ui: [`${R}stores/uiStore`],
  runtime: files(`${R}stores/`, ['runtimeStore', 'activityTransitions']),
  projects: [`${R}stores/projectsStore`],
};

const below = (tiers, name) => {
  const tier = tiers.findIndex((t) => t.includes(name));
  return tiers.slice(0, tier).flat();
};
const serviceLayers = SERVICE_TIERS.flat().map((p) => `main-service:${p}`);
const stateLayers = STATE_ORDER.map((s) => `r-state:${s}`);
const featureLayers = FEATURE_TIERS.flat().map((f) => `r-feature:${f}`);

/** @type {{ name: string, path: string[], was: string[], mayImport: (string|{layer:string,index?:boolean,typeOnly?:boolean})[], hint: string }[]} */
const LAYERS = [
  {
    name: 'shared',
    path: ['src/shared/'],
    was: [],
    mayImport: [],
    hint: 'shared is the bottom layer: pure types and logic, npm only.',
  },
  {
    name: 'shared-ipc',
    path: ['src/shared/ipc/'],
    was: [],
    mayImport: ['shared'],
    hint: 'The IPC contract is types over shared only.',
  },
  {
    name: 'main-utils',
    path: ['src/main/utils/'],
    was: ['src/main/ipc/ipcErrors'],
    mayImport: ['shared', 'shared-ipc'],
    hint: 'main/utils imports shared only; Claude- or git-specific helpers belong in their service package.',
  },
  {
    name: 'main-contract',
    path: ['src/main/claudeContract/'],
    was: [],
    mayImport: ['main-utils', 'shared'],
    hint: 'claudeContract is a leaf: move the pure parser it needs into the contract (D6), never import a service.',
  },
  {
    name: 'main-db',
    path: ['src/main/db/'],
    was: [`${S}DatabaseService`],
    mayImport: ['main-utils', 'shared'],
    hint: 'The DB module imports utils and shared only.',
  },
  ...SERVICE_TIERS.flat().map((pkg) => ({
    name: `main-service:${pkg}`,
    path: [`${S}${pkg}/`],
    was: SERVICE_WAS[pkg],
    mayImport: [
      ...below(SERVICE_TIERS, pkg).map((p) => idx(`main-service:${p}`)),
      idx('main-db'),
      'main-contract',
      'main-utils',
      'shared',
      'shared-ipc',
    ],
    hint: 'A service package imports the index of a lower package (telemetry … tasks), db, claudeContract, utils and shared; take anything higher (control, ipc, main.ts) as a port set at main.ts.',
  })),
  {
    name: 'main-lsp',
    path: ['src/main/lsp/'],
    was: [],
    mayImport: [idx('main-service:telemetry'), 'main-utils', 'shared'],
    hint: 'lsp imports the telemetry index, utils and shared; IpcError lives in main/utils.',
  },
  {
    name: 'main-wizard',
    path: ['src/main/wizard/'],
    was: ['src/main/tui/'],
    mayImport: [...serviceLayers.map(idx), 'main-utils', 'shared'],
    hint: 'The wizard imports service indexes, utils and shared.',
  },
  {
    name: 'main-control',
    path: ['src/main/control/'],
    was: [],
    mayImport: ['main-control:appDeps', 'main-utils', 'shared'],
    hint: 'The control API reaches services only through control/capabilities/appDeps.ts.',
  },
  {
    name: 'main-control:appDeps',
    path: ['src/main/control/capabilities/appDeps'],
    was: [],
    mayImport: ['main-control', ...serviceLayers.map(idx), 'main-utils', 'shared'],
    hint: 'appDeps is the control API’s one port to the services: import their indexes.',
  },
  {
    name: 'main-ipc',
    path: ['src/main/ipc/'],
    was: [],
    mayImport: [
      ...serviceLayers.map(idx),
      idx('main-lsp'),
      idx('main-wizard'),
      'main-utils',
      'shared',
      'shared-ipc',
    ],
    hint: 'IPC handlers parse, call a service index and respond; data goes through services, not db or control.',
  },
  // The channel-set test loads the preload and registers every handler, so it
  // composes both ends of IPC like main.ts does. Nothing else belongs here.
  {
    name: 'main-ipc-contract',
    path: ['src/main/ipc/__tests__/channels.contract'],
    was: [],
    mayImport: [
      'main-ipc',
      'main-db',
      'main-control',
      'preload',
      ...serviceLayers,
      'main-wizard',
      'main-utils',
      'shared',
      'shared-ipc',
    ],
    hint: 'Only the IPC channel-set test composes the preload and main; a handler test mocks its services with vi.mock.',
  },
  {
    name: 'main-root',
    path: ['src/main/*'],
    was: [],
    mayImport: [
      'main-utils',
      ...[
        'main-contract',
        'main-db',
        ...serviceLayers,
        'main-lsp',
        'main-wizard',
        'main-control',
        'main-ipc',
      ].map(idx),
      'shared',
      'shared-ipc',
    ],
    hint: 'The composition root imports each main module through its index.',
  },
  {
    name: 'preload',
    path: ['src/main/preload'],
    was: [],
    mayImport: [typeOnly('shared-ipc'), typeOnly('shared')],
    hint: 'The preload is sandboxed: electron, plus `import type` from shared and shared/ipc.',
  },
  {
    name: 'types',
    path: ['src/types/'],
    was: [],
    mayImport: [typeOnly('shared'), typeOnly('shared-ipc')],
    hint: 'src/types declares types over shared only.',
  },
  {
    name: 'r-lib',
    path: [`${R}lib/`],
    was: [`${R}utils/format`],
    mayImport: ['shared'],
    hint: 'lib is pure: no React, no store, no IPC. Code that calls a store, a toast or electronAPI is an action of its feature.',
  },
  {
    name: 'r-platform',
    path: [`${R}platform/`],
    was: [
      ...files(`${R}lib/`, ['focusedInterval', 'telemetry', 'useSettledTrack']),
      `${R}hooks/useMinuteClock`,
      `${R}sounds`,
      `${R}stores/fanOutStorage`,
      `${R}stores/__tests__/helpers/`,
    ],
    mayImport: ['r-lib', 'shared', 'shared-ipc'],
    hint: 'platform sits under ui, state and features: lib and shared only.',
  },
  {
    name: 'r-ui',
    path: [`${R}ui/`],
    was: [`${C}ui/`, `${R}hooks/useDragReorder`],
    mayImport: ['r-lib', idx('r-platform'), 'shared'],
    hint: 'ui primitives take what they show through props, and reach app state through an injected notifier set at boot, never a store or a feature.',
  },
  ...STATE_ORDER.map((s, i) => ({
    name: `r-state:${s}`,
    path: [`${R}state/${s}/`],
    was: STATE_WAS[s],
    mayImport: [...stateLayers.slice(0, i).map(idx), idx('r-platform'), 'r-lib', 'shared'],
    hint: 'A cross-feature store imports lower stores (settings → ui → runtime → projects), platform, lib and shared; it reaches ui (toasts) through an injected notifier.',
  })),
  ...FEATURE_TIERS.flat().map((f) => ({
    name: `r-feature:${f}`,
    path: [`${R}features/${f}/`],
    was: FEATURE_WAS[f],
    mayImport: [
      ...below(FEATURE_TIERS, f).map((g) => idx(`r-feature:${g}`)),
      ...stateLayers.map(idx),
      idx('r-ui'),
      idx('r-platform'),
      idx('r-lib'),
      'shared',
    ],
    hint: 'A feature imports the index of a feature to its left (terminal … settings), state, ui, platform and lib indexes, and shared; a call the other way is a callback on the lower feature’s interface.',
  })),
  {
    name: 'r-app',
    path: [`${R}app/`, `${R}main`],
    was: [
      `${R}*`,
      `${C}MainContent`,
      ...files(`${R}hooks/`, ['useAppBootstrap', 'useStartupWindow']),
      `${R}gallery/`,
      ...files(`${R}lib/`, ['usePlannedMotion', 'railCrossing', 'inspectorWidths']),
    ],
    mayImport: [
      ...['r-lib', 'r-platform', 'r-ui', ...stateLayers, ...featureLayers].map(idx),
      'shared',
    ],
    hint: 'The app shell imports every renderer module through its index.',
  },
];

// ── Specs → regular expressions ─────────────────────────────────────────────

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// dependency-cruiser refuses a nested quantifier (safe-regex), so a module's
// middle extensions (`.mirror.test`) are a flat `[\w.-]*` before the extension.
const EXT = '(?:[cm]?[jt]sx?)$';

function parseSpec(spec) {
  if (spec.endsWith('/')) return { kind: 'folder', dir: spec };
  if (spec.endsWith('/*')) return { kind: 'glob', dir: spec.slice(0, -1) };
  const slash = spec.lastIndexOf('/');
  return { kind: 'file', dir: spec.slice(0, slash + 1), name: spec.slice(slash + 1) };
}

function specRegex(spec) {
  const s = parseSpec(spec);
  if (s.kind === 'folder') return `${esc(s.dir)}`;
  if (s.kind === 'glob') return `${esc(s.dir)}(?:__tests__/)?[^/]+\\.${EXT}`;
  return `${esc(s.dir)}(?:__tests__/)?${esc(s.name)}\\.[\\w.-]*${EXT}`;
}

/** Whether spec `b` names a region strictly inside spec `a`. */
function inside(a, b) {
  const sa = parseSpec(a);
  const sb = parseSpec(b);
  if (a === b) return false;
  if (sa.kind === 'folder') return sb.dir.startsWith(sa.dir);
  if (sa.kind === 'glob') return sb.kind === 'file' && sb.dir === sa.dir;
  return false;
}

const specsOf = (layer) => [...layer.path, ...layer.was];

/** One regex per layer: its specs, minus the more specific specs of other layers inside them. */
function layerRegex(layer) {
  const own = specsOf(layer);
  const carve = LAYERS.filter((l) => l !== layer)
    .flatMap(specsOf)
    .filter((other) => own.some((mine) => inside(mine, other)));
  const not = carve.length ? `(?!(?:${carve.map(specRegex).join('|')}))` : '';
  return `^${not}(?:${own.map(specRegex).join('|')})`;
}

const BY_NAME = new Map(LAYERS.map((l) => [l.name, l]));
const REGEX = new Map(LAYERS.map((l) => [l.name, layerRegex(l)]));
const COMPILED = LAYERS.map((l) => [l.name, new RegExp(REGEX.get(l.name))]);

/** A layer's public surface: index.ts at its final path (none for a single-file layer). */
function indexFileOf(name) {
  const folder = BY_NAME.get(name).path.find((p) => p.endsWith('/'));
  return folder ? `${folder}index.ts` : null;
}
const indexRegex = (name) => {
  const file = indexFileOf(name);
  return file ? `^${esc(file)}$` : '^$.';
};

const toRel = (file) => file.replace(/\\/g, '/').replace(/^\.\//, '');

/** The layer of a repo-relative path, or null. Throws if the table is ambiguous for it. */
function classify(file) {
  const rel = toRel(file);
  const hits = COMPILED.filter(([, re]) => re.test(rel)).map(([name]) => name);
  if (hits.length > 1) throw new Error(`layers.cjs: ${rel} is in ${hits.join(' and ')}`);
  return hits[0] ?? null;
}

const normalise = (entry) => (typeof entry === 'string' ? { layer: entry } : entry);
const isRenderer = (name) => name.startsWith('r-') || name === 'types';
const TESTS = '(^|/)__tests__/';
// Layer rules judge imports of code; an asset (`sounds/*.wav`) is no module.
const CODE = `^src/.+\\.${EXT}`;
const isTest = (file) => /(^|\/)__tests__\/|\.test\.[cm]?[jt]sx?$/.test(file);

/**
 * Whether `fromFile` may import `toFile` (repo-relative paths). `typeOnly`: the
 * import is erased at compile time (`import type`).
 */
function allowed(fromFile, toFile, opts = {}) {
  const from = toRel(fromFile);
  const to = toRel(toFile);
  if (!new RegExp(CODE).test(to)) return { ok: true };
  if (new RegExp(TESTS).test(to)) {
    return isTest(from)
      ? { ok: true }
      : { ok: false, rule: 'not-to-test', hint: 'Production code never imports a test file.' };
  }
  if (/^src\/(renderer|types)\//.test(from) && to.startsWith('src/main/')) {
    return {
      ok: false,
      rule: 'no-renderer-to-main',
      hint: 'The renderer reaches main only over IPC (window.electronAPI); move a shared type to src/shared.',
    };
  }
  const fromLayer = classify(from);
  const toLayer = classify(to);
  if (!fromLayer || !toLayer || fromLayer === toLayer) return { ok: true };
  const layer = BY_NAME.get(fromLayer);
  const grant = layer.mayImport.map(normalise).find((g) => g.layer === toLayer);
  if (!grant) {
    return {
      ok: false,
      rule: `layer:${fromLayer}`,
      hint: `${fromLayer} may not import ${toLayer}. ${layer.hint}`,
    };
  }
  if (grant.index && to !== indexFileOf(toLayer)) {
    const surface = indexFileOf(toLayer);
    return {
      ok: false,
      rule: `deep:${fromLayer}`,
      hint: `${fromLayer} may import ${toLayer} only through ${surface ?? 'its index'}${surface ? ` (${aliasOf(surface)})` : ''}.`,
    };
  }
  if (grant.typeOnly && !opts.typeOnly) {
    return {
      ok: false,
      rule: `type-only:${fromLayer}`,
      hint: `${fromLayer} may import ${toLayer} with \`import type\` only.`,
    };
  }
  return { ok: true };
}

/** `src/main/services/git/index.ts` → `@main/services/git`. */
function aliasOf(file) {
  return toRel(file)
    .replace(/^src\/(main|renderer|shared)\//, '@$1/')
    .replace(/\/index\.ts$/, '');
}

// ── dependency-cruiser rules ────────────────────────────────────────────────

const TYPE_DEPS = ['type-only', 'pre-compilation-only', 'type-import'];

function toDepcruiseRules() {
  const rules = [
    {
      name: 'no-renderer-to-main',
      severity: 'error',
      comment: allowed('src/renderer/x.ts', 'src/main/x.ts').hint,
      from: { path: '^src/(renderer|types)/' },
      to: { path: '^src/main/' },
    },
    {
      name: 'not-to-test',
      severity: 'error',
      comment: 'Production code never imports a test file.',
      from: { pathNot: ['(^|/)__tests__/', '\\.test\\.[cm]?[jt]sx?$'] },
      to: { path: TESTS },
    },
    {
      name: 'shared-is-pure',
      severity: 'error',
      comment: 'shared runs in both processes: no electron, no Node built-ins.',
      from: { path: REGEX.get('shared'), pathNot: TESTS },
      to: { path: '^electron$', dependencyTypesNot: TYPE_DEPS },
    },
    {
      name: 'shared-is-pure',
      severity: 'error',
      comment: 'shared runs in both processes: no electron, no Node built-ins.',
      from: { path: REGEX.get('shared'), pathNot: TESTS },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'lib-is-pure',
      severity: 'error',
      comment: BY_NAME.get('r-lib').hint,
      from: { path: REGEX.get('r-lib'), pathNot: TESTS },
      to: { path: '(^|/)node_modules/(react|react-dom|zustand)/' },
    },
    // A cycle whose every edge survives compilation breaks module load order.
    {
      name: 'no-runtime-cycle',
      severity: 'error',
      comment: 'A runtime import cycle: break it by moving the shared piece down a layer.',
      from: {},
      to: {
        circular: true,
        dependencyTypesNot: TYPE_DEPS,
        viaOnly: { dependencyTypesNot: TYPE_DEPS },
      },
    },
    // Any other cycle has at least one type-only edge (D3).
    {
      name: 'no-type-cycle',
      severity: 'error',
      comment: 'An import cycle through a type-only import: move the type down a layer.',
      from: {},
      to: { circular: true, dependencyTypes: TYPE_DEPS },
    },
    {
      name: 'no-type-cycle',
      severity: 'error',
      comment: 'An import cycle through a type-only import: move the type down a layer.',
      from: {},
      to: { circular: true, dependencyTypesNot: TYPE_DEPS, via: { dependencyTypes: TYPE_DEPS } },
    },
  ];

  for (const layer of LAYERS) {
    const grants = layer.mayImport.map(normalise);
    const from = { path: REGEX.get(layer.name) };
    const allowedPaths = [REGEX.get(layer.name), ...grants.map((g) => REGEX.get(g.layer)), TESTS];
    if (isRenderer(layer.name)) allowedPaths.push('^src/main/');
    rules.push({
      name: `layer:${layer.name}`,
      severity: 'error',
      comment: layer.hint,
      from,
      to: { path: CODE, pathNot: allowedPaths },
    });
    const indexed = grants.filter((g) => g.index);
    if (indexed.length) {
      rules.push({
        name: `deep:${layer.name}`,
        severity: 'error',
        comment: 'Import another module only through its index.ts.',
        from,
        to: {
          path: indexed.map((g) => REGEX.get(g.layer)),
          pathNot: [...indexed.map((g) => indexRegex(g.layer)), TESTS],
        },
      });
    }
    const typed = grants.filter((g) => g.typeOnly);
    if (typed.length) {
      rules.push({
        name: `type-only:${layer.name}`,
        severity: 'error',
        comment: 'Only `import type` across this boundary.',
        from,
        to: { path: typed.map((g) => REGEX.get(g.layer)), dependencyTypesNot: TYPE_DEPS },
      });
    }
  }
  return rules;
}

// ── Markdown (the CLAUDE.md table) ──────────────────────────────────────────

function grantText(entry) {
  const g = normalise(entry);
  return `\`${g.layer}\`${g.index ? ' index' : ''}${g.typeOnly ? ' (type-only)' : ''}`;
}

function toMarkdown() {
  const rows = LAYERS.map((l) => {
    const may = l.mayImport.length ? l.mayImport.map(grantText).join(', ') : '— (npm only)';
    return `| \`${l.name}\` | ${l.path.map((p) => `\`${p}\``).join(', ')} | ${may} |`;
  });
  return [
    '| layer | path | may import (besides itself) |',
    '|---|---|---|',
    ...rows,
    '| any renderer or `types` | | never `src/main/**` |',
    '',
    'Also: `no-runtime-cycle`, `no-type-cycle`, `not-to-test`, `shared-is-pure`, `lib-is-pure`.',
  ].join('\n');
}

module.exports = { LAYERS, classify, allowed, toDepcruiseRules, toMarkdown, TYPE_DEPS };

if (require.main === module && process.argv.includes('--markdown')) {
  console.log(toMarkdown());
}
