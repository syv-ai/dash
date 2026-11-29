import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

// The UI layers' edges (D89; UI plan U1), each judged twice: by allowed(), the
// table read directly, and by dependency-cruiser running the generated rules
// on a small tree of real files. The tree sits under the repo's .cache/ so its
// npm imports resolve as the app's do (a package's types first).

const require = createRequire(import.meta.url);
const ROOT = resolve(__dirname, '../../..');
const LAYERS = join(ROOT, 'scripts/guard/layers.cjs');
const { allowed } = require(LAYERS) as {
  allowed(from: string, to: string): { ok: true } | { ok: false; rule: string };
};

const R = 'src/renderer';
const FILES: Record<string, string> = {
  [`${R}/ui/components/Alpha.tsx`]: [
    "import { Beta } from './Beta';",
    "import { help } from './alphaHelper';",
    "import { Gamma } from '../blocks/Gamma';",
    "import { Slot } from 'radix-ui';",
    'export const Alpha = [Beta, help, Gamma, Slot];',
  ].join('\n'),
  [`${R}/ui/components/Alpha.test.tsx`]: [
    "import { Beta } from './Beta';",
    "import { Slot } from 'radix-ui';",
    'export const AlphaTest = [Beta, Slot];',
  ].join('\n'),
  [`${R}/ui/components/Beta.tsx`]: 'export const Beta = 1;',
  [`${R}/ui/components/index.ts`]: "export { Beta } from './Beta';",
  [`${R}/ui/components/IconButton.tsx`]: 'export const IconButton = 1;',
  [`${R}/ui/components/alphaHelper.ts`]: 'export const help = 1;',
  [`${R}/ui/blocks/Gamma.tsx`]: 'export const Gamma = 1;',
  [`${R}/ui/blocks/Delta.tsx`]: [
    "import { Beta } from '../components';",
    "import { Button } from '../primitives';",
    'export const Delta = [Beta, Button];',
  ].join('\n'),
  [`${R}/ui/primitives/button.tsx`]: [
    "import { useState } from 'react';",
    "import { marked } from 'marked';",
    "import { Beta } from '../components/Beta';",
    "import { shared } from '../../../shared/types';",
    "import { Slot } from 'radix-ui';",
    'export const Button = [useState, marked, Beta, shared, Slot];',
  ].join('\n'),
  [`${R}/ui/primitives/button.test.tsx`]: [
    "import { marked } from 'marked';",
    'export const ButtonTest = marked;',
  ].join('\n'),
  // The shim: a file that wraps plumbing today, and a new one.
  [`${R}/ui/Popover.tsx`]: "import { Popover } from 'radix-ui';\nexport { Popover };",
  [`${R}/ui/NewMenu.tsx`]: "import { DropdownMenu } from 'radix-ui';\nexport { DropdownMenu };",
  [`${R}/ui/primitives/index.ts`]: "export { Button } from './button';",
  [`${R}/ui/hooks/useThing.ts`]: "export { Button as useThing } from '../primitives/button';",
  [`${R}/features/tasks/View.tsx`]: [
    "import { IconButton } from '../../ui/components/IconButton';",
    "import { Button } from '../../ui/primitives';",
    'export const View = [IconButton, Button];',
  ].join('\n'),
  'src/shared/types.ts': 'export const shared = 1;',
  '.dependency-cruiser.cjs': [
    `const { toDepcruiseRules } = require(${JSON.stringify(LAYERS)});`,
    'module.exports = {',
    '  forbidden: toDepcruiseRules(),',
    '  options: {',
    '    tsPreCompilationDeps: true,',
    '    enhancedResolveOptions: {',
    "      extensions: ['.ts', '.tsx', '.d.ts', '.js', '.mjs', '.cjs', '.json'],",
    "      conditionNames: ['import', 'require', 'node', 'types', 'default'],",
    "      exportsFields: ['exports'],",
    "      mainFields: ['types', 'module', 'main'],",
    '    },',
    "    doNotFollow: { path: 'node_modules' },",
    '  },',
    '};',
  ].join('\n'),
};

/** The rule names the cruiser gives each edge, keyed `from → import specifier`. */
let flagged: Map<string, string[]>;
let fixture: string;

beforeAll(() => {
  mkdirSync(join(ROOT, '.cache'), { recursive: true });
  fixture = mkdtempSync(join(ROOT, '.cache', 'ui-layers-'));
  for (const [file, text] of Object.entries(FILES)) {
    mkdirSync(dirname(join(fixture, file)), { recursive: true });
    writeFileSync(join(fixture, file), `${text}\n`);
  }
  const { stdout } = spawnSync(
    process.execPath,
    [
      join(ROOT, 'node_modules/dependency-cruiser/bin/dependency-cruiser.mjs'),
      'src',
      '--config',
      '.dependency-cruiser.cjs',
      '--output-type',
      'json',
    ],
    { cwd: fixture, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  const result = JSON.parse(stdout) as {
    modules: { source: string; dependencies: { module: string; rules?: { name: string }[] }[] }[];
  };
  flagged = new Map(
    result.modules.flatMap((m) =>
      m.dependencies.map((d) => [
        `${m.source} → ${d.module}`,
        (d.rules ?? []).map((r) => r.name).sort(),
      ]),
    ),
  );
}, 60_000);

afterAll(() => rmSync(fixture, { recursive: true, force: true }));

/** Both judges on one edge; `to` is the resolved path of a source import, null for npm. */
function verdicts(from: string, specifier: string, to: string | null) {
  const cruiser = flagged.get(`${from} → ${specifier}`);
  if (!cruiser) throw new Error(`the cruiser saw no edge ${from} → ${specifier}`);
  if (to === null) return { cruiser };
  const v = allowed(from, to);
  return { cruiser, allowed: v.ok ? [] : [v.rule] };
}

describe('the UI layers', () => {
  it.each([
    [
      'a component never imports another component',
      `${R}/ui/components/Alpha.tsx`,
      './Beta',
      `${R}/ui/components/Beta.tsx`,
      ['sealed:r-ui:components'],
    ],
    [
      'a component imports its own .ts helper',
      `${R}/ui/components/Alpha.tsx`,
      './alphaHelper',
      `${R}/ui/components/alphaHelper.ts`,
      [],
    ],
    [
      'a component never imports a block',
      `${R}/ui/components/Alpha.tsx`,
      '../blocks/Gamma',
      `${R}/ui/blocks/Gamma.tsx`,
      ['layer:r-ui:components'],
    ],
    [
      'a primitive never imports a component',
      `${R}/ui/primitives/button.tsx`,
      '../components/Beta',
      `${R}/ui/components/Beta.tsx`,
      ['layer:r-ui:primitives'],
    ],
    [
      'a primitive never imports @shared',
      `${R}/ui/primitives/button.tsx`,
      '../../../shared/types',
      'src/shared/types.ts',
      ['layer:r-ui:primitives'],
    ],
    [
      'a feature imports a component through its index only',
      `${R}/features/tasks/View.tsx`,
      '../../ui/components/IconButton',
      `${R}/ui/components/IconButton.tsx`,
      ['deep:r-feature:tasks'],
    ],
    [
      'a feature imports the primitives index',
      `${R}/features/tasks/View.tsx`,
      '../../ui/primitives',
      `${R}/ui/primitives/index.ts`,
      [],
    ],
    [
      'a block imports the components index',
      `${R}/ui/blocks/Delta.tsx`,
      '../components',
      `${R}/ui/components/index.ts`,
      [],
    ],
    [
      'a block imports the primitives index',
      `${R}/ui/blocks/Delta.tsx`,
      '../primitives',
      `${R}/ui/primitives/index.ts`,
      [],
    ],
    [
      'a colocated component test imports a component',
      `${R}/ui/components/Alpha.test.tsx`,
      './Beta',
      `${R}/ui/components/Beta.tsx`,
      [],
    ],
    [
      'a hook never imports a primitive',
      `${R}/ui/hooks/useThing.ts`,
      '../primitives/button',
      `${R}/ui/primitives/button.tsx`,
      ['layer:r-ui:hooks'],
    ],
  ])('%s', (_, from, specifier, to, rules) => {
    expect(verdicts(from, specifier, to)).toEqual({ cruiser: rules, allowed: rules });
  });

  it.each([
    [
      'only a primitive imports Radix',
      `${R}/ui/components/Alpha.tsx`,
      'radix-ui',
      ['plumbing-in-primitives'],
    ],
    [
      'a primitive imports only the listed packages',
      `${R}/ui/primitives/button.tsx`,
      'marked',
      ['primitive-npm'],
    ],
    ['a primitive imports react', `${R}/ui/primitives/button.tsx`, 'react', []],
    ['a primitive imports Radix', `${R}/ui/primitives/button.tsx`, 'radix-ui', []],
    [
      'a colocated component test imports Radix',
      `${R}/ui/components/Alpha.test.tsx`,
      'radix-ui',
      [],
    ],
    [
      'a colocated primitive test imports any package',
      `${R}/ui/primitives/button.test.tsx`,
      'marked',
      [],
    ],
    ['a shim file that wraps Radix today imports it', `${R}/ui/Popover.tsx`, 'radix-ui', []],
    [
      'a new shim file never imports Radix',
      `${R}/ui/NewMenu.tsx`,
      'radix-ui',
      ['plumbing-in-primitives'],
    ],
  ])('%s', (_, from, specifier, rules) => {
    expect(verdicts(from, specifier, null)).toEqual({ cruiser: rules });
  });
});
