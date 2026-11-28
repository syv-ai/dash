// Boundary rules for `pnpm lint:boundaries`. The rules are generated from the
// layer table (scripts/guard/layers.cjs), which owns them; edit that, not this.
// Known violations live in .dependency-cruiser-known-violations.json and are
// reported as ignored; a new one fails. Regenerate the baseline (only ever to
// shrink it) with:
//   depcruise src --config .dependency-cruiser.cjs --output-type baseline > .dependency-cruiser-known-violations.json
const { toDepcruiseRules } = require('./scripts/guard/layers.cjs');

module.exports = {
  forbidden: toDepcruiseRules(),
  options: {
    // Count `import type` edges (D3): the rules tell them apart by dependency type.
    tsPreCompilationDeps: true,
    // Both tsconfigs carry the same three aliases, so one resolves both trees.
    tsConfig: { fileName: 'tsconfig.json' },
    enhancedResolveOptions: {
      extensions: ['.ts', '.tsx', '.d.ts', '.js', '.mjs', '.cjs', '.json'],
      conditionNames: ['import', 'require', 'node', 'types', 'default'],
      exportsFields: ['exports'],
      mainFields: ['types', 'module', 'main'],
    },
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '\\.(css|html|svg|png|md)$' },
    cache: { folder: 'node_modules/.cache/dependency-cruiser', strategy: 'content' },
  },
};
