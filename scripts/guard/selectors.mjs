// The one owner of what the guarded renderer rules match and where each is
// allowed (the effects allow-list is refactor plan D10). eslint.config.mjs
// imports these.

/** A React effect: allowed only in the sanctioned primitives. */
export const EFFECT_RULE = {
  selector:
    'CallExpression[callee.name=/^use(Layout)?Effect$/], CallExpression[callee.property.name=/^use(Layout)?Effect$/]',
  message:
    '[effect] React effects live only in the sanctioned primitives (ui/primitives, ui/components, ui/hooks, platform/react, useXtermHost, useEditorBinding); move the side effect into a store.',
};

/** Direct IPC: the renderer's one door to main is platform/. */
export const IPC_RULE = {
  selector: "MemberExpression[object.name='window'][property.name='electronAPI']",
  message: '[ipc] Reach main through platform/ipc, not window.electronAPI.',
};

/**
 * Each raw control (a form element or a link) and the one primitive that may
 * render it; every other file, other primitives too, composes that primitive.
 * `select` has none: Dash's Select is Radix's.
 */
export const RAW_ELEMENT_OWNERS = {
  button: { primitive: 'Button', file: 'src/renderer/ui/primitives/button.tsx' },
  input: { primitive: 'Input', file: 'src/renderer/ui/primitives/input.tsx' },
  textarea: { primitive: 'Textarea', file: 'src/renderer/ui/primitives/textarea.tsx' },
  a: { primitive: 'TextLink', file: 'src/renderer/ui/primitives/text-link.tsx' },
  select: { primitive: 'Select', file: null },
};

/**
 * A binding JSX can render as an element type: a capitalised name, not an
 * ALL_CAPS constant (`const Comp = 'button'`, `{ as: Tag = 'a' }`).
 */
const ELEMENT_TYPE_BINDING = [
  'VariableDeclarator[id.name=/^[A-Z](?![A-Z0-9_]+$)/]',
  'AssignmentPattern[left.name=/^[A-Z](?![A-Z0-9_]+$)/]',
  'AssignmentExpression[left.name=/^[A-Z](?![A-Z0-9_]+$)/]',
];

/**
 * The raw element as a restriction, its message naming the primitive to use:
 * the JSX tag, or its name as a string that becomes an element type (bound to
 * an element-type name, directly or as one branch, or `createElement`'s type).
 */
export const rawElementRule = (element) => {
  const tag = `Literal[value='${element}']`;
  const bound = ELEMENT_TYPE_BINDING.flatMap((binding) =>
    ['', ' > ConditionalExpression', ' > LogicalExpression', ' > TSAsExpression'].map(
      (via) => `${binding}${via} > ${tag}`,
    ),
  );
  const created = [
    "CallExpression[callee.name='createElement']",
    "CallExpression[callee.property.name='createElement']",
  ].map((call) => `${call}[arguments.0.value='${element}']`);
  return {
    selector: [`JSXOpeningElement[name.name='${element}']`, ...bound, ...created].join(', '),
    message: `[raw] Use ${RAW_ELEMENT_OWNERS[element].primitive} from ui/primitives, not a raw <${element}>.`,
  };
};

/** bus.emit is for tests; production code receives events, it does not fake them. */
export const BUS_EMIT_RULE = {
  selector: "CallExpression[callee.object.name='bus'][callee.property.name='emit']",
  message: '[bus-emit] bus.emit is for tests; production code subscribes with bus.on.',
};

/**
 * A bridge method passed as a value rather than called: it forwards every
 * argument across IPC, so `onClick={ipc().autoUpdateCheck}` sends the React
 * event to main.
 */
export const BRIDGE_METHOD_VALUE_RULES = [
  "MemberExpression[object.type='CallExpression'][object.callee.name='ipc']",
  "MemberExpression[object.type='MemberExpression'][object.object.name='window'][object.property.name='electronAPI']",
].map((member) => ({
  selector: `${member}:not(CallExpression > MemberExpression.callee)`,
  message:
    'Call a bridge method; passing it as a value forwards every argument (a React event, say) across IPC. Wrap it: () => ipc().method().',
}));

/**
 * A name used as a value: an identifier anywhere but a non-computed object key
 * (`{ localStorage: true }` names a field, not the global), or a computed
 * member's constant string (`window['localStorage']`, `` window[`x`] ``).
 */
const named = (pattern) =>
  [
    `Identifier[name=${pattern}]:not(ObjectExpression > Property[computed=false] > Identifier.key)`,
    `MemberExpression[computed=true] > Literal.property[value=${pattern}]`,
    `MemberExpression[computed=true] > TemplateLiteral.property[expressions.length=0] > TemplateElement[value.cooked=${pattern}]`,
  ].join(', ');

/**
 * Web Storage and intervals outside platform/: values go through a
 * StorageKey on platform/storage, ticks through platform/clock. Matches the
 * name anywhere it is used (`localStorage.x`, `window.localStorage`,
 * `window['localStorage']`, `typeof setInterval`).
 */
export const PLATFORM_ONLY_RULES = [
  {
    selector: named('/^(localStorage|sessionStorage)$/'),
    message:
      '[storage] Read and write through a StorageKey with storage from @renderer/platform, not Web Storage.',
  },
  {
    selector: named('/^setInterval$/'),
    message: '[timer] Tick with clock.every from @renderer/platform, not setInterval.',
  },
];

/**
 * The eslint plugins eslint.config.mjs registers the guarded rules under: the
 * renderer rules below (`guard/<name>`), `bridge/method-value` and
 * `platform/only`. The agent hook runs exactly these.
 */
export const GUARDED_PLUGINS = /** @type {const} */ (['guard', 'bridge', 'platform']);

const TESTS = ['src/renderer/**/__tests__/**'];

// The UI layers (layers.cjs). Blocks compose and hold no effect (UI plan U-D8).
export const EFFECT_UI_FILES = ['src/renderer/ui/{primitives,components,hooks}/**'];

export const SANCTIONED_EFFECT_FILES = [
  ...EFFECT_UI_FILES,
  'src/renderer/platform/react.ts',
  'src/renderer/features/terminal/engine/useXtermHost.ts',
  'src/renderer/features/editor/binding/useEditorBinding.ts',
];

export const PLATFORM_FILES = ['src/renderer/platform/**'];

/** Where each guarded rule applies: the renderer minus its allowed files and tests. */
export const RENDERER_RULES = {
  effect: { rule: EFFECT_RULE, ignores: [...SANCTIONED_EFFECT_FILES, ...TESTS] },
  ipc: { rule: IPC_RULE, ignores: [...PLATFORM_FILES, ...TESTS] },
  'bus-emit': { rule: BUS_EMIT_RULE, ignores: [...PLATFORM_FILES, ...TESTS] },
  ...Object.fromEntries(
    Object.entries(RAW_ELEMENT_OWNERS).map(([element, { file }]) => [
      `raw-${element}`,
      { rule: rawElementRule(element), ignores: [...(file ? [file] : []), ...TESTS] },
    ]),
  ),
};
