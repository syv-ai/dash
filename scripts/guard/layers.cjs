// The layer table: which layer a file is in, and what each layer may import.
// The one owner of the boundary rules. .dependency-cruiser.cjs is
// generated from it (toDepcruiseRules); the tests call classify and allowed.
//
// A layer's files are named by specs, relative to the repo root:
//   'src/x/'      a folder and everything under it
//   'src/x/*'     the files directly in a folder (and its __tests__/)
//   'src/x/name'  one module, with its tests (name.test.ts, __tests__/name.*.test.ts)
// A test whose name does not match its subject is listed by name. A file
// belongs to the layer with the most specific spec that matches it: a file
// spec beats a folder, a deeper folder beats a shallower one.
//
// `mayImport` lists the layers a layer may import besides itself; `idx(x)`
// allows only x's index.ts, `typeOnly(x)` only type imports. Anything not
// listed is forbidden. Targets under __tests__/ are left to `not-to-test`.
// A `sealed` layer's components (.tsx) do not import each other either: what
// composes one is a layer above (ui/components). A `spansProcesses`
// layer is a renderer test that runs main's code beside the renderer's, so
// `no-renderer-to-main` leaves it to its grants.

const idx = (layer) => ({ layer, index: true });
const typeOnly = (layer) => ({ layer, typeOnly: true });
const typeOnlyIdx = (layer) => ({ layer, index: true, typeOnly: true });

// ── Main services. Tiers lowest first; a package may import the index of a
// package in a strictly lower tier. The order is the one the code has,
// measured, not a guess. HookServer (claude)
// reaches session and usage through the HookPorts main.ts connects.
const SERVICE_TIERS = [
  ['telemetry', 'levels'],
  ['appUpdate', 'git'],
  ['projects', 'forge', 'comments', 'ports'],
  ['review', 'claude'],
  ['memory'],
  ['editor', 'session'],
  ['worktree', 'usage', 'health', 'claude/update'],
  ['tasks'],
  // Sessions shown as conversations: a plugin, which no service may know of.
  // What a lower one asks of it is a port main.ts connects.
  ['conversation'],
];

const S = 'src/main/services/';
const files = (dir, names) => names.map((n) => dir + n);

// ── Renderer features. Same tier rule as the services.
const FEATURE_TIERS = [
  // "Open in IDE": what any feature that names a folder or a file offers.
  ['ide'],
  // prompt: the grammar of a message to Claude, for any box one is written in.
  [
    'terminal',
    'prompt',
    'files',
    'memory',
    'usage',
    'claudeUpdate',
    'appUpdate',
    'control',
    'ports',
  ],
  // Each shows what a leaf holds: the agent's files and memory, health beside usage.
  ['agent', 'systemHealth'],
  ['editor'],
  ['comments', 'links'],
  ['git'],
  ['review'],
  ['tasks'],
  // A task's issues: its prompt (terminal), its forge's sign-in offers (review).
  ['issues'],
  ['projects'],
  ['inspector', 'sidebar', 'notifications', 'settings'],
  // ⌘K: finds the sidebar's tasks, every feature's commands and the editor's files.
  ['palette'],
  // A task's session in place of its terminal: a plugin, which no feature may know
  // of. What it takes over, a lower feature offers (terminal's setTaskTyper).
  ['conversation'],
];

const R = 'src/renderer/';
const UI = `${R}ui/`;
const UI_LAYERS = ['r-ui:hooks', 'r-ui:primitives', 'r-ui:components', 'r-ui:blocks'];

// ── Renderer cross-feature stores, lowest first.
const STATE_ORDER = ['settings', 'accounts', 'projects', 'keyboard', 'ui', 'runtime'];
const below = (tiers, name) => {
  const tier = tiers.findIndex((t) => t.includes(name));
  return tiers.slice(0, tier).flat();
};
const serviceLayers = SERVICE_TIERS.flat().map((p) => `main-service:${p}`);
const stateLayers = STATE_ORDER.map((s) => `r-state:${s}`);
const featureLayers = FEATURE_TIERS.flat().map((f) => `r-feature:${f}`);

/** @type {{ name: string, path: string[], mayImport: (string|{layer:string,index?:boolean,typeOnly?:boolean})[], sealed?: boolean, spansProcesses?: boolean, hint: string }[]} */
const LAYERS = [
  {
    name: 'shared',
    path: ['src/shared/'],
    mayImport: [],
    hint: 'shared is the bottom layer: pure types and logic, npm only.',
  },
  {
    name: 'shared-conversation',
    path: ['src/shared/conversation/'],
    mayImport: ['shared'],
    hint: 'What both halves of the conversation view share: pure types and logic over shared.',
  },
  {
    name: 'shared-ipc',
    path: ['src/shared/ipc/'],
    mayImport: ['shared', typeOnly('shared-conversation'), typeOnly('shared-ipc:contracts')],
    hint: 'shared/ipc is types over shared, and the contract’s types (`import type`), so no zod reaches what imports it.',
  },
  {
    name: 'shared-ipc:contracts',
    path: ['src/shared/ipc/contracts/'],
    mayImport: ['shared', typeOnly('shared-conversation'), 'shared-ipc'],
    hint: 'The contract declares channels with zod over shared and shared/ipc; only main imports its values, everything else `import type`.',
  },
  {
    name: 'main-utils',
    path: ['src/main/utils/'],
    mayImport: ['shared', 'shared-ipc'],
    hint: 'main/utils imports shared only; Claude- or git-specific helpers belong in their service package.',
  },
  {
    name: 'main-contract',
    path: ['src/main/claudeContract/'],
    mayImport: ['main-utils', 'shared'],
    hint: 'claudeContract is a leaf: move the pure parser it needs into the contract (parsing what Claude Code prints is its job), never import a service.',
  },
  {
    name: 'main-contract:screenReader',
    path: ['src/main/claudeContract/screenReader/'],
    mayImport: ['main-contract', 'main-utils', 'shared', 'shared-conversation'],
    hint: 'How Claude Code draws and posts a session shown as a conversation: read by that service alone.',
  },
  {
    name: 'main-db',
    path: ['src/main/db/'],
    mayImport: ['main-utils', 'shared'],
    hint: 'The DB module imports utils and shared only.',
  },
  ...SERVICE_TIERS.flat().map((pkg) => ({
    name: `main-service:${pkg}`,
    path: [`${S}${pkg}/`],
    mayImport: [
      ...below(SERVICE_TIERS, pkg).map((p) => idx(`main-service:${p}`)),
      idx('main-db'),
      'main-contract',
      ...(pkg === 'conversation' ? [idx('main-contract:screenReader'), 'shared-conversation'] : []),
      'main-utils',
      'shared',
      'shared-ipc',
    ],
    hint: 'A service package imports the index of a lower package (telemetry … tasks), db, claudeContract, utils and shared; take anything higher (control, ipc, main.ts) as a port set at main.ts.',
  })),
  {
    name: 'main-lsp',
    path: ['src/main/lsp/'],
    mayImport: [idx('main-service:telemetry'), 'main-utils', 'shared'],
    hint: 'lsp imports the telemetry index, utils and shared; IpcError lives in main/utils.',
  },
  {
    name: 'main-wizard',
    path: ['src/main/wizard/'],
    mayImport: [...serviceLayers.map(idx), idx('main-db'), 'main-utils', 'shared'],
    hint: 'The wizard imports service indexes, the db index, utils and shared.',
  },
  {
    name: 'main-control',
    path: ['src/main/control/'],
    mayImport: ['main-control:appDeps', ...serviceLayers.map(typeOnlyIdx), 'main-utils', 'shared'],
    hint: 'The control API takes service types from their indexes (`import type`); every runtime value reaches it through control/capabilities/appDeps.ts.',
  },
  {
    name: 'main-control:appDeps',
    path: ['src/main/control/capabilities/appDeps'],
    mayImport: ['main-control', ...serviceLayers.map(idx), idx('main-db'), 'main-utils', 'shared'],
    hint: 'appDeps is the control API’s one port to the services and the db: import their indexes.',
  },
  // Capability tests that run on the real review repos and editor path rule:
  // they build those deps themselves, as appDeps does. Nothing else belongs here.
  {
    name: 'main-control-integration',
    path: files('src/main/control/capabilities/__tests__/', ['review', 'show']),
    mayImport: ['main-control', ...serviceLayers, idx('main-db'), 'main-utils', 'shared'],
    hint: 'Only the review and show capability tests run on real services; any other control test fakes its deps.',
  },
  {
    name: 'main-ipc',
    path: ['src/main/ipc/'],
    mayImport: [
      ...serviceLayers.map(idx),
      idx('main-db'),
      idx('main-lsp'),
      idx('main-wizard'),
      'main-utils',
      'shared',
      'shared-ipc',
      'shared-ipc:contracts',
    ],
    hint: 'IPC handlers parse, call a service or db index and respond; never control.',
  },
  // The channel-set test loads the preload and registers every handler, so it
  // composes both ends of IPC like main.ts does. Nothing else belongs here.
  {
    name: 'main-ipc-contract',
    path: ['src/main/ipc/__tests__/channels.contract'],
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
      'shared-ipc:contracts',
    ],
    hint: 'Only the IPC channel-set test composes the preload and main; a handler test mocks its services with vi.mock.',
  },
  {
    name: 'main-root',
    path: ['src/main/*'],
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
    mayImport: [typeOnly('shared-ipc'), typeOnly('shared-ipc:contracts'), typeOnly('shared')],
    hint: 'The preload is sandboxed: electron, plus `import type` from shared, shared/ipc and its contract.',
  },
  {
    name: 'types',
    path: ['src/types/'],
    mayImport: [typeOnly('shared'), typeOnly('shared-ipc')],
    hint: 'src/types declares types over shared only.',
  },
  {
    name: 'r-lib',
    path: [`${R}lib/`],
    mayImport: ['shared'],
    hint: 'lib is pure: no React, no store, no IPC. Code that calls a store, a toast or electronAPI is an action of its feature.',
  },
  {
    name: 'r-platform',
    path: [`${R}platform/`],
    mayImport: ['r-lib', 'shared', 'shared-ipc', typeOnly('shared-ipc:contracts')],
    hint: 'platform sits under ui, state and features: lib and shared only, and the IPC contract’s types (`import type`: no zod in the renderer).',
  },
  // The UI layers: hooks under primitives under components
  // under blocks, each imported through its index.
  {
    name: 'r-ui:tests',
    path: [`${UI}__tests__/`],
    mayImport: [],
    hint: 'ui/__tests__ holds test helpers the ui layers share (the markup seam): npm only.',
  },
  {
    name: 'r-ui:hooks',
    path: [`${UI}hooks/`],
    mayImport: ['r-lib'],
    hint: 'ui/hooks are React and DOM hooks over lib only.',
  },
  {
    name: 'r-ui:primitives',
    path: [`${UI}primitives/`],
    mayImport: ['r-ui:hooks', 'r-lib'],
    hint: 'A primitive is Dash’s wrapper on one Radix/shadcn component: plumbing, other primitives, lib and ui/hooks. No @shared, platform, state, component or feature.',
  },
  {
    name: 'r-ui:components',
    path: [`${UI}components/`],
    mayImport: [idx('r-ui:primitives'), idx('r-ui:hooks'), 'r-lib'],
    sealed: true,
    hint: 'A component imports primitives (ui/primitives/index.ts), lib, ui/hooks and its own .ts helpers, never another component: what composes a component is a block.',
  },
  {
    name: 'r-ui:blocks',
    path: [`${UI}blocks/`],
    mayImport: [
      idx('r-ui:components'),
      idx('r-ui:primitives'),
      idx('r-ui:hooks'),
      'r-lib',
      typeOnly('shared'),
    ],
    hint: 'A shared block composes components and primitives and takes its data as props: no store, platform or feature.',
  },
  ...STATE_ORDER.map((s, i) => ({
    name: `r-state:${s}`,
    path: [`${R}state/${s}/`],
    mayImport: [...stateLayers.slice(0, i).map(idx), idx('r-platform'), 'r-lib', 'shared'],
    hint: 'A cross-feature store imports lower stores (settings → projects → ui → runtime), platform, lib and shared; it reaches ui (toasts) through an injected notifier.',
  })),
  ...FEATURE_TIERS.flat().map((f) => ({
    name: `r-feature:${f}`,
    path: [`${R}features/${f}/`],
    mayImport: [
      ...below(FEATURE_TIERS, f).map((g) => idx(`r-feature:${g}`)),
      ...stateLayers.map(idx),
      ...UI_LAYERS.map(idx),
      idx('r-platform'),
      idx('r-lib'),
      ...(f === 'conversation' ? ['shared-conversation'] : []),
      'shared',
    ],
    hint: 'A feature imports the index of a feature to its left (terminal … settings, in FEATURE_TIERS order), state, ui, platform and lib indexes, and shared; a call the other way is a callback on the lower feature’s interface.',
  })),
  // The comment-positions model test: the renderer's comments store, range
  // trackers and working models over main's own diff-comments handlers, repo
  // and migrations on an in-memory database. Nothing else belongs here.
  {
    name: 'comments-model-integration',
    path: ['src/renderer/features/comments/__tests__/commentPositions.model'],
    spansProcesses: true,
    mayImport: [
      'r-feature:comments',
      idx('r-platform'),
      'main-ipc',
      idx('main-service:comments'),
      idx('main-db'),
      'shared',
    ],
    hint: 'Only the comment-positions model test runs main beside the renderer; any other renderer test fakes window.electronAPI.',
  },
  {
    name: 'r-app',
    path: [`${R}app/`, `${R}*`],
    mayImport: [
      ...['r-lib', 'r-platform', ...UI_LAYERS, ...stateLayers, ...featureLayers].map(idx),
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

const specsOf = (layer) => layer.path;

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
/**
 * `no-orphan-index`: the index.ts of every layer another imports through its
 * index. A filesystem fact, not an edge, so scripts/guard/indexes.mjs checks
 * it in `pnpm lint:boundaries`, not dependency-cruiser.
 */
function requiredIndexes() {
  const indexed = new Set(
    LAYERS.flatMap((l) =>
      l.mayImport
        .map(normalise)
        .filter((g) => g.index)
        .map((g) => g.layer),
    ),
  );
  return [...indexed].map((name) => ({ layer: name, file: indexFileOf(name) }));
}
/** Its surface files: index.ts, and beside it views.ts and browser.ts, where a feature keeps
 *  its components so its index stays Node-safe. */
const surfaceOf = (name) => {
  const index = indexFileOf(name);
  return index
    ? ['index.ts', 'views.ts', 'browser.ts'].map((f) => index.replace(/index\.ts$/, f))
    : [];
};
const indexRegex = (name) => {
  const file = indexFileOf(name);
  return file ? `^${esc(file.replace(/index\.ts$/, ''))}(?:index|views|browser)\\.ts$` : '^$.';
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
// A test file, in __tests__/ or colocated: what isTest() tells, for a rule's pathNot.
const TEST_FILES = [TESTS, '\\.test\\.[cm]?[jt]sx?$'];
// Layer rules judge imports of code; an asset (`sounds/*.wav`) is no module.
const CODE = `^src/.+\\.${EXT}`;
const isTest = (file) => TEST_FILES.some((re) => new RegExp(re).test(file));

/**
 * Whether `fromFile` may import `toFile` (repo-relative paths). `typeOnly`: the
 * import is erased at compile time (`import type`). The same table read
 * directly rather than through dependency-cruiser: the tests use it as the
 * oracle that the generated rules flag exactly the edges it refuses.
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
  if (
    /^src\/(renderer|types)\//.test(from) &&
    to.startsWith('src/main/') &&
    !BY_NAME.get(classify(from))?.spansProcesses
  ) {
    return {
      ok: false,
      rule: 'no-renderer-to-main',
      hint: 'The renderer reaches main only over IPC (window.electronAPI); move a shared type to src/shared.',
    };
  }
  const fromLayer = classify(from);
  const toLayer = classify(to);
  if (!fromLayer || !toLayer) return { ok: true };
  const layer = BY_NAME.get(fromLayer);
  if (fromLayer === toLayer) {
    const components = [from, to].every((f) => f.endsWith('.tsx') && !isTest(f));
    return layer.sealed && components
      ? { ok: false, rule: `sealed:${fromLayer}`, hint: layer.hint }
      : { ok: true };
  }
  const grant = layer.mayImport.map(normalise).find((g) => g.layer === toLayer);
  if (!grant) {
    return {
      ok: false,
      rule: `layer:${fromLayer}`,
      hint: `${fromLayer} may not import ${toLayer}. ${layer.hint}`,
    };
  }
  if (grant.index && !surfaceOf(toLayer).includes(to)) {
    const surface = indexFileOf(toLayer);
    return {
      ok: false,
      rule: `deep:${fromLayer}`,
      hint: `${fromLayer} may import ${toLayer} only through ${surface ?? 'its index'}${surface ? ` (${aliasOf(surface)}, its views.ts for components, its browser.ts for browser-only code)` : ''}.`,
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

// A component of a feature or the app shell. ui's primitives are not judged:
// its one barrel is .tsx throughout, and loads under Node.
const FEATURE_VIEW = '^src/renderer/(?:features|app)/.+\\.tsx$';
const INDEX_TS = '^src/renderer/.+/index\\.ts$';
// What only a primitive wraps, and the packages a primitive may import at all.
// Radix comes only as `radix-ui` (U7a dropped the old `@radix-ui/react-*`). No `.d.ts`
// exemption: the resolver takes a package's types first (`cmdk`, `marked` and
// `react-resizable-panels` resolve to their .d.ts), so one would let them through.
const UI_PLUMBING_NPM =
  'node_modules/(radix-ui/|cmdk/|sonner/|@shadcn/react/|react-resizable-panels/)';
const PRIMITIVE_NPM =
  'node_modules/(react|react-dom|radix-ui|cmdk|sonner|@shadcn/react|react-resizable-panels|class-variance-authority|lucide-react)/';
const PRIMITIVES = '^src/renderer/ui/primitives/';

// The layers `no-renderer-to-main` leaves to their grants.
const SPANNING = LAYERS.filter((l) => l.spansProcesses).map((l) => REGEX.get(l.name));

function toDepcruiseRules() {
  const rules = [
    {
      name: 'no-renderer-to-main',
      severity: 'error',
      comment: allowed('src/renderer/x.ts', 'src/main/x.ts').hint,
      from: { path: '^src/(renderer|types)/', pathNot: SPANNING },
      to: { path: '^src/main/' },
    },
    {
      name: 'not-to-test',
      severity: 'error',
      comment: 'Production code never imports a test file.',
      from: { pathNot: TEST_FILES },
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
    // An index.ts is Node-safe, so a store test or a boot module that
    // imports it loads no view. ui's one barrel is the exception.
    // `export type … from './X.tsx'` is flagged too, though it is erased: a
    // `reachable` rule takes paths only (no `dependencyTypesNot`), so it
    // cannot tell a type-only edge. Move the type to a .ts file beside it.
    {
      name: 'no-tsx-in-index',
      severity: 'error',
      comment:
        "An index.ts reaches no component of a feature, directly or through what it imports, `export type` included (the rule cannot tell a type-only edge): put components in the module's views.ts, a type a view shares in a .ts file.",
      from: { path: INDEX_TS, pathNot: '^src/renderer/ui/' },
      to: { path: FEATURE_VIEW, reachable: true },
    },
    // Nor Monaco, xterm or sonner, which need a browser: no rule here, as the
    // resolver takes their types first and a static edge to a .d.ts cannot
    // tell a load. src/renderer/__tests__/nodeSafeIndexes.test.ts imports each
    // such index under Node with them mocked to throw.
    // The other two surfaces of a feature: views.ts is its components and
    // nothing else, so a helper is never reached through a barrel of views;
    // browser.ts is its browser-only code that is no component (what holds
    // xterm or Monaco), and reaches no view either.
    {
      name: 'views-are-components',
      severity: 'error',
      // `export type … from './x.ts'` is flagged on purpose: a type is no
      // component either, and belongs on index.ts.
      comment:
        'A views.ts re-exports components (.tsx) only, types included: logic and types go on index.ts, browser-only code that is no component on browser.ts.',
      from: { path: '^src/renderer/features/[^/]+/views\\.ts$' },
      to: { path: CODE, pathNot: '\\.tsx$' },
    },
    {
      name: 'no-tsx-in-browser',
      severity: 'error',
      comment:
        'A browser.ts reaches no component of a feature: a helper that needs a view belongs in that view.',
      from: { path: '^src/renderer/features/[^/]+/browser\\.ts$' },
      to: { path: FEATURE_VIEW, reachable: true },
    },
    {
      name: 'plumbing-in-primitives',
      severity: 'error',
      comment:
        'Radix, cmdk, sonner and react-resizable-panels are imported only by ui/primitives: use the primitive that wraps it.',
      from: { path: '^src/', pathNot: [PRIMITIVES, ...TEST_FILES] },
      to: { path: UI_PLUMBING_NPM },
    },
    {
      name: 'primitive-npm',
      severity: 'error',
      comment: 'A primitive imports only the listed packages: add one to PRIMITIVE_NPM on purpose.',
      from: { path: PRIMITIVES, pathNot: TEST_FILES },
      to: { path: 'node_modules/', pathNot: PRIMITIVE_NPM },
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
    // Any other cycle has at least one type-only edge: a type import still
    // couples, though only a runtime cycle breaks module load order.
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
    if (layer.sealed) {
      const component = `${REGEX.get(layer.name)}.+\\.tsx$`;
      rules.push({
        name: `sealed:${layer.name}`,
        severity: 'error',
        comment: layer.hint,
        from: { path: component, pathNot: TEST_FILES },
        to: { path: component, pathNot: TEST_FILES },
      });
    }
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
        // An index-only grant's deep imports are `deep:` already: judge its index alone.
        to: {
          path: typed.map((g) => (g.index ? indexRegex(g.layer) : REGEX.get(g.layer))),
          dependencyTypesNot: TYPE_DEPS,
        },
      });
    }
  }
  return rules;
}

module.exports = { LAYERS, classify, allowed, requiredIndexes, toDepcruiseRules, TYPE_DEPS };
