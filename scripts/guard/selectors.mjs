// The one owner of what the counted renderer rules match and where each is
// allowed (D10). eslint.config.mjs and eslint.ratchet.config.mjs import these;
// scripts/guard/ratchet.mjs counts what they find against baseline.json.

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

/** A raw form element outside the ui/ primitives. */
export const RAW_ELEMENT_RULE = {
  selector: 'JSXOpeningElement[name.name=/^(button|input|select|textarea)$/]',
  message: '[raw] Use the ui/ primitive instead of a raw form element.',
};

/** bus.emit is for tests; production code receives events, it does not fake them. */
export const BUS_EMIT_RULE = {
  selector: "CallExpression[callee.object.name='bus'][callee.property.name='emit']",
  message: '[bus-emit] bus.emit is for tests; production code subscribes with bus.on.',
};

/**
 * A bridge method passed as a value rather than called: it forwards every
 * argument across IPC, so `onClick={ipc().autoUpdateCheck}` sends the React
 * event to main. Not counted: an error from the start (eslint.config.mjs).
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
 * Web Storage and intervals outside platform/: values go through a
 * StorageKey on platform/storage, ticks through platform/clock. Matches the
 * name anywhere (`localStorage.x`, `window.localStorage`, `typeof setInterval`).
 * Not counted: an error from the start (eslint.config.mjs).
 */
export const PLATFORM_ONLY_RULES = [
  {
    selector: 'Identifier[name=/^(localStorage|sessionStorage)$/]',
    message:
      '[storage] Read and write through a StorageKey with storage from @renderer/platform, not Web Storage.',
  },
  {
    selector: "Identifier[name='setInterval']",
    message: '[timer] Tick with clock.every from @renderer/platform, not setInterval.',
  },
];

const TESTS = ['src/renderer/**/__tests__/**'];

// The UI layers (layers.cjs). Blocks compose and hold no effect (UI plan U-D8).
export const PRIMITIVE_FILES = ['src/renderer/ui/primitives/**'];
export const EFFECT_UI_FILES = ['src/renderer/ui/{primitives,components,hooks}/**'];
// Today's ui files, in the layers.cjs shim until U3 moves them into the layers.
const SHIM_UI_FILES = ['src/renderer/ui/*'];
// Raw elements stay allowed across ui until U4 narrows `raw` to PRIMITIVE_FILES.
const UI_FILES = ['src/renderer/ui/**'];

export const SANCTIONED_EFFECT_FILES = [
  ...EFFECT_UI_FILES,
  ...SHIM_UI_FILES,
  // The two blocks that still hold an effect, sanctioned by name as the shim
  // sanctioned them: ConfirmModal's focus-on-open goes with U3a (AlertDialog
  // focuses its action); Tree's reveal effect has no step yet.
  'src/renderer/ui/blocks/ConfirmModal.tsx',
  'src/renderer/ui/blocks/Tree.tsx',
  'src/renderer/platform/react.ts',
  'src/renderer/features/terminal/engine/useXtermHost.ts',
  'src/renderer/features/editor/binding/useEditorBinding.ts',
];

export const PLATFORM_FILES = ['src/renderer/platform/**'];

/** Where each counted rule applies: the renderer minus its allowed files and tests. */
export const COUNTED = {
  effect: { rule: EFFECT_RULE, ignores: [...SANCTIONED_EFFECT_FILES, ...TESTS] },
  ipc: { rule: IPC_RULE, ignores: [...PLATFORM_FILES, ...TESTS] },
  raw: { rule: RAW_ELEMENT_RULE, ignores: [...UI_FILES, ...TESTS] },
  'bus-emit': { rule: BUS_EMIT_RULE, ignores: [...PLATFORM_FILES, ...TESTS] },
};
