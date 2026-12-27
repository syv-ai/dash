// The one owner of what the guarded renderer rules match and where each is
// allowed (four places to audit for effects, not every file). eslint.config.mjs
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
 * The components that render a control, so a control lent by `asChild`
 * (`<DropdownMenuTrigger asChild><IconButton/>`) lands on one. `ListRow` is
 * one only in its button form (no `as`, no `labelButton`), which the rule
 * tells from the attributes written on it.
 */
export const CONTROL_COMPONENTS = [
  'Button',
  'IconButton',
  'BadgeButton',
  'RowMarkButton',
  'CopyButton',
  'DisclosureButton',
  'TextLink',
  'Input',
  'Textarea',
  'Select',
  'SelectTrigger',
  'Checkbox',
  'Switch',
  'Slider',
  'Tab',
  'TabsTrigger',
  'PillTab',
  'FolderTab',
  'RailItem',
];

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

/**
 * Each widget role and what renders it: a primitive on Radix (which sets the
 * role itself), or the one file that owns a widget Radix doesn't have. An
 * element given one of these roles anywhere else is a hand-made control.
 */
export const WIDGET_ROLE_OWNERS = {
  button: { roles: ['button'], use: 'Button', file: null },
  link: { roles: ['link'], use: 'TextLink', file: null },
  checkbox: { roles: ['checkbox'], use: 'Checkbox', file: null },
  radio: { roles: ['radio', 'radiogroup'], use: 'Segmented or ToggleGroup', file: null },
  switch: { roles: ['switch'], use: 'Switch', file: null },
  tab: { roles: ['tab', 'tablist'], use: 'Tabs', file: null },
  menu: {
    roles: ['menu', 'menubar', 'menuitem', 'menuitemcheckbox', 'menuitemradio'],
    use: 'DropdownMenu or ContextMenu',
    file: null,
  },
  combobox: { roles: ['combobox'], use: 'Combobox', file: null },
  slider: { roles: ['slider', 'spinbutton'], use: 'Slider', file: null },
  textbox: { roles: ['textbox', 'searchbox'], use: 'Input or Textarea', file: null },
  grid: { roles: ['grid', 'treegrid', 'gridcell'], use: 'Tree or a list of ListRows', file: null },
  // Radix has no tree, text field's suggestion list or window splitter:
  // these own theirs, the roles and the presses on their items.
  tree: { roles: ['tree', 'treeitem'], use: 'Tree', file: 'src/renderer/ui/blocks/Tree.tsx' },
  listbox: {
    roles: ['listbox', 'option'],
    use: 'Select, Command or SuggestionMenu',
    file: 'src/renderer/ui/primitives/suggestion-menu.tsx',
  },
  separator: {
    roles: ['separator'],
    use: 'ColumnHandle or ResizableHandle',
    file: 'src/renderer/ui/primitives/columns.tsx',
  },
};

/** Where a role's value sits: the attribute's own value, or what an
 *  expression gives (a branch, a fallback), not what it compares. */
const roleValues = (holder, literal) => [
  `${holder} > ${literal}`,
  `${holder} > JSXExpressionContainer > ${literal}`,
  `${holder} ConditionalExpression > ${literal}.consequent`,
  `${holder} ConditionalExpression > ${literal}.alternate`,
  `${holder} LogicalExpression > ${literal}.right`,
];

/** A widget's roles set on any element (an intrinsic one or a component's
 *  `role` prop), on an object that is spread onto one, or kept in a
 *  constant named for a role; as a string or a template with nothing in it.
 *  Best effort beyond that: a role read from a constant of any other name
 *  (`role={kind}`), or built in a template, is not seen. */
export const widgetRoleRule = (widget) => {
  const { roles, use } = WIDGET_ROLE_OWNERS[widget];
  const value = `/^(${roles.join('|')})$/`;
  const values = [
    `Literal[value=${value}]`,
    `TemplateLiteral[expressions.length=0]:has(> TemplateElement[value.cooked=${value}])`,
  ];
  const holders = [
    "JSXAttribute[name.name='role']",
    "Property[key.name='role']",
    "Property[key.value='role']",
    'VariableDeclarator[id.name=/role$/i]',
  ];
  return {
    selector: holders
      .flatMap((holder) => values.flatMap((literal) => roleValues(holder, literal)))
      .join(', '),
    message: `[role] A role="${roles.join('|')}" is a hand-made control: use ${use}.`,
  };
};

/** An intrinsic element that is no control (a `div`, `span`, `li`, `svg`…);
 *  the raw controls themselves are `RAW_ELEMENT_OWNERS`'. */
const NON_CONTROL_NAME = `[name.type='JSXIdentifier'][name.name=/^(?!(a|button|input|textarea|select|option|summary)$)[a-z]/]`;
/** The roles of a widget Radix doesn't have (a tree's items, a suggestion
 *  list's options, a row's handles), which the role rules confine to their owner. */
const OWNED_ROLES = Object.values(WIDGET_ROLE_OWNERS).flatMap(({ roles, file }) =>
  file ? roles : [],
);
/** An element of such a widget: its role says what it is, and its owner
 *  gives it its press and keys. */
const OWNED_ITEM = `:has(> JSXAttribute[name.name='role'][value.value=/^(${OWNED_ROLES.join('|')})$/])`;
const NON_CONTROL = `JSXOpeningElement${NON_CONTROL_NAME}:not(${OWNED_ITEM})`;

/** What lends a control's behaviour to its child (`asChild`): a button, or
 *  a Radix trigger. A context menu's trigger is a region, not a control. */
const LENDS_CONTROL = `JSXElement:has(> JSXOpeningElement[name.name=/^(Button|IconButton|BadgeButton|(?!ContextMenu)[A-Za-z]*Trigger)$/]:has(> JSXAttribute[name.name='asChild']))`;

/** What can't take a lent control's behaviour: anything but an intrinsic
 *  control, a `CONTROL_COMPONENTS` one, or `ListRow` as a button (a `div`,
 *  a `Card`, a `SettingRow`, a `ListRow` with `as` or `labelButton`). */
const LENT_TO_NON_CONTROL = [
  `JSXOpeningElement[name.type='JSXIdentifier']`,
  `:not([name.name=/^(a|button|input|textarea|select|option|summary|${CONTROL_COMPONENTS.join('|')})$/])`,
  `:not([name.name='ListRow']:not(:has(> JSXAttribute[name.name=/^(as|labelButton)$/])))`,
].join('');

/** The child a control is lent to: written in place, or one branch of a
 *  condition. A child passed in a variable (`{children}`, `{row}`) is
 *  beyond what lint can see. */
const lentChild = (element) => [
  `${LENDS_CONTROL} > JSXElement > ${element}`,
  `${LENDS_CONTROL} > JSXExpressionContainer > LogicalExpression > JSXElement.right > ${element}`,
  `${LENDS_CONTROL} > JSXExpressionContainer > ConditionalExpression > JSXElement.consequent > ${element}`,
  `${LENDS_CONTROL} > JSXExpressionContainer > ConditionalExpression > JSXElement.alternate > ${element}`,
];

/**
 * A press on an element that is no control: an action a mouse reaches and
 * Tab, Enter and Space don't, a context menu's included; or a control's
 * behaviour lent to such an element. Not here: a double or middle click, an
 * accelerator for an action a control or key also offers (a comment's Edit,
 * a tab's close); and a capture-phase listener, a container watching the
 * presses on its controls (an editor group taking focus).
 */
export const CLICK_TARGET_RULE = {
  selector: [
    `${NON_CONTROL} > JSXAttribute[name.name=/^on(Click|ContextMenu|MouseDown|MouseUp|PointerDown|PointerUp)$/]`,
    ...lentChild(LENT_TO_NON_CONTROL),
  ].join(', '),
  message:
    '[click] A press on a non-control reaches no keyboard: make the action a Button (variant="bare", asChild on a real control, or `stretched` inside a `stretch-host` when the surface holds other controls).',
};

/** Keys on an element made focusable by hand: a control of its own. Keys
 *  on a container (bubbling from its controls) are fine. */
export const KEY_TARGET_RULE = {
  selector: `${NON_CONTROL}:has(> JSXAttribute[name.name='tabIndex']) > JSXAttribute[name.name=/^onKey(Down|Up|Press)$/]`,
  message:
    '[keys] A focusable non-control with its own keys is a hand-made control: use the primitive for the widget (Button, Tabs, Tree…).',
};

/**
 * A `title` on an intrinsic element: the browser's own tooltip, in its own
 * look, slow, and never on keyboard focus. A component's `title` prop is its
 * own. An `iframe`'s is its accessible name (the frame shows no tip), so it
 * stays.
 */
export const NATIVE_TITLE_RULE = {
  selector:
    "JSXOpeningElement[name.type='JSXIdentifier'][name.name=/^(?!iframe$)[a-z]/] > JSXAttribute[name.name='title']",
  message:
    "[native-title] A title attribute is the browser's tooltip: wrap the element in Tooltip from ui/primitives.",
};

/** bus.emit is for tests; production code receives events, it does not fake them. */
export const BUS_EMIT_RULE = {
  selector: "CallExpression[callee.object.name='bus'][callee.property.name='emit']",
  message: '[bus-emit] bus.emit is for tests; production code subscribes with bus.on.',
};

/**
 * A bridge method passed as a value rather than called: it forwards every
 * argument across IPC, so `onClick={ipc().send}` sends the React event to main.
 */
export const BRIDGE_METHOD_VALUE_RULES = [
  "MemberExpression[object.type='CallExpression'][object.callee.name='ipc']",
  "MemberExpression[object.type='MemberExpression'][object.object.name='window'][object.property.name='electronAPI']",
].map((member) => ({
  selector: `${member}:not(CallExpression > MemberExpression.callee)`,
  message:
    "Call the bridge; passing `ipc().invoke` (or a method) as a value forwards every argument (a React event, say) across IPC. Wrap it: () => ipc().invoke('<channel>').",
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
 * The calls that hand a link to the OS or to a new window, each with the only
 * files that may make it: every other link goes through main's
 * LinkOpener, from the renderer by `openLink`. memoryIpc opens Dash's own
 * memory folder, never a link; TextLink's `window.open` reaches the opener
 * through the window's open handler.
 */
export const LINK_DOOR_OWNERS = {
  'open-external': {
    object: ['shell'],
    method: 'openExternal',
    files: ['src/main/linkOpenerDeps.ts'],
  },
  'open-path': {
    object: ['shell'],
    method: 'openPath',
    files: ['src/main/linkOpenerDeps.ts', 'src/main/ipc/memoryIpc.ts'],
  },
  'window-open': {
    object: ['window', 'globalThis', 'self'],
    method: 'open',
    files: ['src/renderer/ui/primitives/text-link.tsx'],
  },
};

/**
 * `<object>.<method>` read in any spelling (`shell.x`, `electron.shell.x`,
 * `shell['x']`, `const { x } = shell`), and Electron's `shell` taken under
 * another name (`import { shell as s }`, `const { shell: s } = electron`),
 * which would hide the call from the rest.
 */
export const linkDoorRule = (door) => {
  const { object, method } = LINK_DOOR_OWNERS[door];
  const names = `/^(${object.join('|')})$/`;
  const of = (node) => `:matches([${node}.name=${names}], [${node}.property.name=${names}])`;
  const renamed = object.includes('shell')
    ? [
        "ImportSpecifier[imported.name='shell'][local.name!='shell']",
        "ObjectPattern > Property[key.name='shell'][value.type='Identifier'][value.name!='shell']",
      ]
    : [];
  return {
    selector: [
      `MemberExpression[computed=false][property.name='${method}']${of('object')}`,
      `MemberExpression[computed=true][property.value='${method}']${of('object')}`,
      `VariableDeclarator${of('init')} > ObjectPattern > Property[key.name='${method}']`,
      ...renamed,
    ].join(', '),
    message:
      door === 'window-open'
        ? '[link-door] Open a link with openLink from @renderer/platform; only TextLink hands one to window.open.'
        : `[link-door] shell.${method} hands a link to the OS: open it through main's LinkOpener (linkOpenerDeps.ts).`,
  };
};

/** The one file that records a task's session in the database. */
export const TASK_SESSION_OWNER = 'src/main/services/session/taskSessions.ts';

/**
 * `databaseService.setTaskSession` and `noteTaskSession`, called or taken: only
 * their wrappers in TASK_SESSION_OWNER also have the token total read.
 */
export const TASK_SESSION_RULE = {
  selector: [
    "MemberExpression[object.name='databaseService'][property.name=/^(set|note)TaskSession$/]",
    "VariableDeclarator[init.name='databaseService'] > ObjectPattern > Property[key.name=/^(set|note)TaskSession$/]",
  ].join(', '),
  message:
    "[task-session] Record a task's session through setTaskSession or noteTaskSession in services/session/taskSessions.ts: they also have its token total read again.",
};

/**
 * The eslint plugins eslint.config.mjs registers the guarded rules under: the
 * renderer rules below (`guard/<name>`), `bridge/method-value`,
 * `platform/only`, the link doors (`links/<door>`), `db/task-session`, main's
 * `imports/through-alias` (relativeImports.mjs), the tests'
 * `imports/warm-reimports` (warmReimports.mjs), `faults/caught-errors`
 * (caughtErrors.mjs) and eslint-plugin-regexp's
 * `regexp/no-super-linear-backtracking` and `regexp/no-super-linear-move`. The
 * agent hook runs exactly these, on an edit under `src/`, not under `scripts/`.
 */
export const GUARDED_PLUGINS = /** @type {const} */ ([
  'guard',
  'bridge',
  'platform',
  'links',
  'imports',
  'comments',
  'regexp',
  'db',
  'faults',
]);

const TESTS = ['src/renderer/**/__tests__/**'];

// The UI layers (layers.cjs). Blocks compose, so they hold no effect.
export const EFFECT_UI_FILES = ['src/renderer/ui/{primitives,components,hooks}/**'];

export const SANCTIONED_EFFECT_FILES = [
  ...EFFECT_UI_FILES,
  'src/renderer/platform/react.ts',
  'src/renderer/features/terminal/engine/useXtermHost.ts',
  'src/renderer/features/editor/binding/useEditorBinding.ts',
];

export const PLATFORM_FILES = ['src/renderer/platform/**'];

/** Where each guarded rule applies: the renderer minus its allowed files and tests. */
const PANEL_WORDS = 'property.name=/^(action|title|label)$/';
/**
 * Claude Code's own words, tested in the conversation view. What they mean is
 * read once, by the screen's readers, which the recorded screens hold to each
 * new version; a test here would go wrong with nobody told.
 */
export const CLAUDE_WORDS_RULE = {
  selector: [
    `BinaryExpression[operator=/^[!=]==$/]:has(> MemberExpression[${PANEL_WORDS}]):has(> Literal)`,
    "BinaryExpression[operator=/^[!=]==$/]:has(> Identifier[name='action']):has(> Literal)",
    `CallExpression[callee.property.name=/^(test|exec)$/] > MemberExpression.arguments[${PANEL_WORDS}]`,
    `CallExpression[callee.property.name=/^(match|replace|split|startsWith|endsWith|includes)$/] > MemberExpression.callee > MemberExpression.object[${PANEL_WORDS}]`,
  ].join(', '),
  message:
    "The view tests no words of Claude Code's: read them in claudeContract/screenReader/readers and put what they mean on the panel.",
};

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
  ...Object.fromEntries(
    Object.entries(WIDGET_ROLE_OWNERS).map(([widget, { file }]) => [
      `role-${widget}`,
      { rule: widgetRoleRule(widget), ignores: [...(file ? [file] : []), ...TESTS] },
    ]),
  ),
  'click-target': { rule: CLICK_TARGET_RULE, ignores: TESTS },
  'key-target': { rule: KEY_TARGET_RULE, ignores: TESTS },
  'native-title': { rule: NATIVE_TITLE_RULE, ignores: TESTS },
  'claude-words': {
    rule: CLAUDE_WORDS_RULE,
    files: ['src/renderer/features/conversation/**/*.{ts,tsx}'],
    ignores: TESTS,
  },
};
