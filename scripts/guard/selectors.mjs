// The one owner of what the counted renderer rules match and where each is
// allowed (D10). eslint.config.mjs and eslint.ratchet.config.mjs import these;
// scripts/guard/ratchet.mjs counts what they find against baseline.json.
// Each glob list holds today's path and the final one (P6), so the rules hold
// through the moves.

/** A React effect: allowed only in the sanctioned primitives. */
export const EFFECT_RULE = {
  selector:
    'CallExpression[callee.name=/^use(Layout)?Effect$/], CallExpression[callee.property.name=/^use(Layout)?Effect$/]',
  message:
    '[effect] React effects live only in the sanctioned primitives (ui/, platform/react, useXtermHost, useEditorBinding); move the side effect into a store.',
};

/** Direct IPC: the renderer's one door to main is platform/. */
export const IPC_RULE = {
  selector: "MemberExpression[object.name='window'][property.name='electronAPI']",
  message: '[ipc] Reach main through platform/ipc, not window.electronAPI.',
};

/** A raw form element outside the ui/ primitives. */
export const RAW_ELEMENT_RULE = {
  selector: 'JSXOpeningElement[name.name=/^(button|input|select|textarea)$/]',
  message: '[raw] Use the components/ui/ primitive instead of a raw form element.',
};

/** bus.emit is for tests; production code receives events, it does not fake them. */
export const BUS_EMIT_RULE = {
  selector: "CallExpression[callee.object.name='bus'][callee.property.name='emit']",
  message: '[bus-emit] bus.emit is for tests; production code subscribes with bus.on.',
};

const TESTS = ['src/renderer/**/__tests__/**'];

export const UI_FILES = ['src/renderer/components/ui/**', 'src/renderer/ui/**'];

export const SANCTIONED_EFFECT_FILES = [
  ...UI_FILES,
  'src/renderer/platform/react.ts',
  'src/renderer/features/terminal/engine/useXtermHost.ts',
  'src/renderer/features/editor/binding/useEditorBinding.ts',
];

export const IPC_FILES = ['src/renderer/platform/**'];

/** Where each counted rule applies: the renderer minus its allowed files and tests. */
export const COUNTED = {
  effect: { rule: EFFECT_RULE, ignores: [...SANCTIONED_EFFECT_FILES, ...TESTS] },
  ipc: { rule: IPC_RULE, ignores: [...IPC_FILES, ...TESTS] },
  raw: { rule: RAW_ELEMENT_RULE, ignores: [...UI_FILES, ...TESTS] },
  'bus-emit': { rule: BUS_EMIT_RULE, ignores: [...IPC_FILES, ...TESTS] },
};
