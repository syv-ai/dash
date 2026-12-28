import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import checkFile from 'eslint-plugin-check-file';
import regexp from 'eslint-plugin-regexp';
import globals from 'globals';
import { plugin as shadcn } from '@shadcn/lint';
import { builtinRules } from 'eslint/use-at-your-own-risk';
import {
  BRIDGE_METHOD_VALUE_RULES,
  GUARDED_PLUGINS,
  LINK_DOOR_OWNERS,
  PLATFORM_FILES,
  PLATFORM_ONLY_RULES,
  RENDERER_RULES,
  TASK_SESSION_OWNER,
  TASK_SESSION_RULE,
  linkDoorRule,
} from './scripts/guard/selectors.mjs';
import { PRE_ALIAS_BOOT_FILES, throughAliasRule } from './scripts/guard/relativeImports.mjs';
import { caughtErrorsRule } from './scripts/guard/caughtErrors.mjs';
import { noPlanRefsRule } from './scripts/guard/planRefs.mjs';
import { warmReimportsRule } from './scripts/guard/warmReimports.mjs';

const [GUARD, BRIDGE, PLATFORM, LINKS, IMPORTS, COMMENTS, REGEXP, DB, FAULTS] = GUARDED_PLUGINS;

// One object: a file under two of its rules may not see the plugin redefined.
const importsPlugin = {
  rules: { 'through-alias': throughAliasRule, 'warm-reimports': warmReimportsRule },
};

// They log an error themselves, as each reports it another way than `caught` does
// (an uncaught one, an IPC channel's, a module's that didn't start) or runs before it can.
const REPORTING_FILES = [
  'src/shared/caught.ts',
  'src/main/entry.ts',
  'src/main/ipc/implement.ts',
  'src/main/ipc/instrumentIpc.ts',
  'src/main/services/telemetry/globalErrorHandler.ts',
  'src/renderer/main.tsx',
  'src/renderer/app/boot.ts',
];

// Motion is calm: every transition and animation takes a motion token
// (`duration-quick|calm|slow`, `ease-settle|calm`, or `MOTION_MS`/`EASE` from
// lib/motion), never an ad-hoc length or curve. Flags a Tailwind
// `duration-N`/`duration-[…]` or stock `ease-*` class, and an inline
// `'<prop> Nms <curve>'` transition, in strings and templates alike.
const AD_HOC_MOTION =
  '/(^|[\\s:])(duration-(\\d|\\[)|ease-(in|out|in-out|linear|\\[))|\\d+m?s (ease|linear|cubic-bezier)/';
const adHocMotion = [
  `Literal[value=${AD_HOC_MOTION}]`,
  `TemplateElement[value.raw=${AD_HOC_MOTION}]`,
].map((selector) => ({
  selector,
  message:
    'Motion is calm: use a motion token (duration-quick|calm|slow, ease-settle|calm, lib/motion), never an ad-hoc duration or curve.',
}));

export default tseslint.config(
  // Only src/ and scripts/ are linted. The roots live here, not on the command
  // line, so `pnpm lint`, `pnpm fix` and both hooks, which hand eslint whatever
  // changed, give a file the same verdict.
  {
    ignores: ['*', '!src/', '!scripts/', '**/*.config.{js,cjs,mjs,ts}'],
  },
  {
    ignores: ['scripts/**/*.{js,mjs,cjs}'],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
  },
  // A key destructured only to leave it out of `...rest` is not unused: `const { t: _t, ...rest } = sample`.
  {
    files: ['scripts/**/*.{js,mjs,cjs}'],
    extends: [js.configs.recommended],
    rules: { 'no-unused-vars': ['error', { ignoreRestSiblings: true }] },
  },
  {
    files: ['scripts/**/*.{js,mjs,cjs}'],
    ignores: ['scripts/perf/page/**'],
    languageOptions: { globals: globals.node },
  },
  // Smoke's files hold functions it runs in the page (`inPage(() => …)`)
  // beside their Node code, so both sets of globals hold there.
  {
    files: ['scripts/smoke/**/*.{js,mjs,cjs}'],
    languageOptions: { globals: globals.browser },
  },
  // Each runs in the page as a plain script, and perf's CDP client calls the
  // `run` it declares.
  {
    files: ['scripts/perf/page/**/*.js'],
    languageOptions: { sourceType: 'script', globals: globals.browser },
    rules: {
      'no-unused-vars': ['error', { ignoreRestSiblings: true, varsIgnorePattern: '^run$' }],
    },
  },
  // A regex whose time grows super-linearly with its input (by backtracking,
  // or by retrying a long run from each of its characters) can stall a thread
  // for minutes on hostile text (a hook payload, forge text, a file, terminal
  // output). The agent hook reports it at an edit under src/, not under scripts/.
  {
    files: ['src/**/*.{ts,tsx,js,mjs,cjs}', 'scripts/**/*.{ts,js,mjs,cjs}'],
    plugins: { [REGEXP]: regexp },
    rules: {
      [`${REGEXP}/no-super-linear-backtracking`]: 'error',
      [`${REGEXP}/no-super-linear-move`]: 'error',
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2020,
      sourceType: 'module',
      parserOptions: {
        // This repo has sibling tsconfigs with non-standard names (renderer and main)
        // rather than project references, so list them explicitly — projectService
        // would only discover the root tsconfig.json and miss src/main.
        project: ['./tsconfig.json', './tsconfig.main.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    plugins: {
      'react-hooks': reactHooks,
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/no-require-imports': 'off',
      // Type-aware rules — catch unhandled async in an async-heavy Electron app.
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/await-thenable': 'error',
      // React hooks correctness: deps are honest; a dep the rule can't see is a disable with its reason.
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
    },
  },
  // One import per module (a type-only one may stand beside it).
  {
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      'no-duplicate-imports': ['error', { allowSeparateTypeImports: true }],
    },
  },
  // Main reaches another module by alias (relativeImports.mjs), but for the
  // boot files that load before the aliases exist.
  {
    files: ['src/main/**/*.ts'],
    ignores: PRE_ALIAS_BOOT_FILES,
    plugins: { [IMPORTS]: importsPlugin },
    rules: { [`${IMPORTS}/through-alias`]: 'error' },
  },
  // A test file that re-imports modules after vi.resetModules also imports one of
  // them statically, so the first transform is outside a test's timeout. Any one
  // satisfies it, an unrelated helper import too: it can't see the graph (warmReimports.mjs).
  {
    files: ['src/**/*.{test,spec}.{ts,tsx}'],
    plugins: { [IMPORTS]: importsPlugin },
    rules: { [`${IMPORTS}/warm-reimports`]: 'error' },
  },
  // A comment says its reason, never a private planning log's ID (planRefs.mjs).
  {
    files: ['src/**/*.{ts,tsx}'],
    plugins: { [COMMENTS]: { rules: { 'no-plan-refs': noPlanRefsRule } } },
    rules: { [`${COMMENTS}/no-plan-refs`]: 'error' },
  },
  // A caught error goes through `caught` (src/shared/caught.ts), which tells a
  // fault from an answer and reports it: a handler neither only logs its error
  // nor drops a wide block's (caughtErrors.mjs). `console.info` is for a notice.
  {
    files: ['src/**/*.{ts,tsx}'],
    // `caughtAs` hands on the name it was given, which the rule reads at its callers.
    ignores: ['src/**/__tests__/**', 'src/renderer/app/gallery/**', 'src/shared/caught.ts'],
    plugins: { [FAULTS]: { rules: { 'caught-errors': caughtErrorsRule } } },
    rules: { [`${FAULTS}/caught-errors`]: 'error' },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/**/__tests__/**', 'src/renderer/app/gallery/**', ...REPORTING_FILES],
    rules: { 'no-console': ['error', { allow: ['log', 'info', 'debug'] }] },
  },
  // Main sends the renderer events only through broadcast/sendTo, which are
  // typed by MainEvents (@shared/ipc). The selector goes by the literal
  // channel, so it holds whatever the receiver is called (win.webContents,
  // event.sender, a stored sender).
  {
    files: ['src/main/**/*.ts'],
    ignores: ['src/main/utils/broadcast.ts', 'src/main/**/__tests__/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "CallExpression[callee.property.name='send'][arguments.0.type=/^(Literal|TemplateLiteral)$/]",
          message:
            'Send renderer events with broadcast() or sendTo() from @main/utils/broadcast: they are typed by MainEvents.',
        },
      ],
    },
  },
  // A task's session is recorded in one place, which has its token total read
  // again (selectors.mjs).
  {
    files: ['src/main/**/*.ts'],
    ignores: [TASK_SESSION_OWNER, 'src/main/**/__tests__/**'],
    plugins: {
      [DB]: { rules: { 'task-session': builtinRules.get('no-restricted-syntax') } },
    },
    rules: { [`${DB}/task-session`]: ['error', TASK_SESSION_RULE] },
  },
  // Main's stateful modules are class instances, so a method handed on detached
  // (`.map(databaseService.getTask)`, destructured, a callback) throws when it
  // reaches `this`, which tsc can't see. A dependency that is a plain function is
  // typed as a function property, the honest type. Tests read mocks by reference
  // (`vi.mocked(ipcMain.handle)`), never through `this`. The renderer's
  // method-typed props and init scopes are not yet converted.
  {
    files: ['src/main/**/*.ts'],
    ignores: ['src/main/**/__tests__/**'],
    rules: { '@typescript-eslint/unbound-method': 'error' },
  },
  // File-naming convention (see CLAUDE.md > Code Style > File naming): PascalCase
  // for files whose primary export is a React component or class, camelCase for
  // function/value modules. Enforced where it maps cleanly to a directory;
  // src/main mixes class files (PascalCase) and function modules (camelCase) in
  // the same dirs, so it's documented but not globbed here.
  {
    files: ['src/**/*.{ts,tsx}'],
    plugins: { 'check-file': checkFile },
    rules: {
      'check-file/filename-naming-convention': [
        'error',
        {
          // Components are PascalCase (AppShell.tsx, TaskModal.tsx)…
          'src/renderer/app/**/!(use*).tsx': 'PASCAL_CASE',
          'src/renderer/features/**/!(use*).tsx': 'PASCAL_CASE',
          // …but a primitive is named as its registry entry, so the case tells the layer.
          'src/renderer/ui/primitives/**/*.tsx': 'KEBAB_CASE',
          'src/renderer/ui/{components,blocks}/**/!(use*).tsx': 'PASCAL_CASE',
          // …but a co-located hook stays camelCase even when it needs JSX and
          // must therefore be .tsx (useWizardToasts.tsx).
          'src/renderer/app/**/use*.tsx': 'CAMEL_CASE',
          'src/renderer/features/**/use*.tsx': 'CAMEL_CASE',
          'src/renderer/ui/**/use*.tsx': 'CAMEL_CASE',
          // Function/value modules are camelCase (hooks, stores, helpers). A
          // feature's .ts files mix classes (SessionRegistry) and modules, as
          // main does, so they are not globbed.
          'src/renderer/app/**/*.ts': 'CAMEL_CASE',
          'src/renderer/ui/hooks/**/*.ts': 'CAMEL_CASE',
          'src/renderer/state/**/*.ts': 'CAMEL_CASE',
          'src/renderer/lib/**/*.ts': 'CAMEL_CASE',
          'src/renderer/platform/**/*.ts': 'CAMEL_CASE',
        },
        // Treat `format.test.ts` / `*.d.ts` as `format` / name — ignore the
        // middle extension when checking the base name's case.
        { ignoreMiddleExtensions: true },
      ],
    },
  },
  // Design-system lint (renderer only), errors outside ui/primitives.
  // The theme is discovered from src/renderer/index.css (the one stylesheet
  // importing Tailwind); components are whatever is imported from a ui layer's index.
  {
    files: ['src/renderer/**/*.{ts,tsx}'],
    plugins: { shadcn },
    settings: {
      shadcn: {
        componentImports: ['^@renderer/ui/(primitives|components|blocks)$'],
        note: 'Tokens and type scale live in src/renderer/index.css; primitives in src/renderer/ui/.',
      },
    },
    rules: {
      'shadcn/no-arbitrary-values': 'error',
      'shadcn/no-raw-colors': 'error',
      'shadcn/no-inline-styles': 'error',
      'shadcn/no-unknown-classes': 'error',
      'shadcn/no-restyle': [
        'error',
        {
          allow: ['layout'],
          contracts: [
            // Containers whose padding is their content's inset: the caller's.
            {
              pattern: '^(Tabs|VirtualList|MeasuringRows|MessageScroller|MessageScrollerItem)$',
              allow: ['layout', 'spacing'],
            },
            // Bases whose look comes from what builds on them, beyond the
            // little they own (a tab's and a fold trigger's focus ring, the
            // pill tab): a tab strip's tab, a fold's trigger, a label, an
            // alert's title, a counts column's colour.
            {
              pattern:
                '^(Tab|TabIndicator|CollapsibleTrigger|Label|AlertDialogTitle|AlertDialogDescription|CharColumn)$',
              allow: ['*'],
            },
          ],
        },
      ],
      'shadcn/require-static-classes': 'error',
      'no-restricted-syntax': ['error', ...adHocMotion],
    },
  },
  // The guarded renderer rules (selectors.mjs): effects, direct IPC, raw
  // controls and bus.emit, each where it is allowed. Each is core
  // `no-restricted-syntax` under its own name, so each keeps its own file scope
  // (one `no-restricted-syntax` entry per file would override the others).
  {
    files: ['src/renderer/**/*.{ts,tsx}'],
    plugins: {
      [GUARD]: {
        rules: Object.fromEntries(
          Object.keys(RENDERER_RULES).map((name) => [
            name,
            builtinRules.get('no-restricted-syntax'),
          ]),
        ),
      },
    },
  },
  ...Object.entries(RENDERER_RULES).map(([name, { rule, ignores, files }]) => ({
    files: files ?? ['src/renderer/**/*.{ts,tsx}'],
    ignores,
    rules: { [`${GUARD}/${name}`]: ['error', rule] },
  })),
  // ui/primitives owns raw styling: Dash's wrappers on Radix and the registry.
  {
    files: ['src/renderer/ui/primitives/**'],
    rules: {
      'shadcn/no-arbitrary-values': 'off',
      'shadcn/no-raw-colors': 'off',
      'shadcn/no-inline-styles': 'off',
      'shadcn/no-unknown-classes': 'off',
      'shadcn/no-restyle': 'off',
      'shadcn/require-static-classes': 'off',
    },
  },
  // Components are built from primitives, restyling them by design, so
  // no-restyle is off there, and require-static-classes, which only feeds it.
  {
    files: ['src/renderer/ui/components/**'],
    rules: { 'shadcn/no-restyle': 'off', 'shadcn/require-static-classes': 'off' },
  },

  // A bridge method is called, never passed as a value (selectors.mjs). Tests
  // may read a mocked one (`expect(ipc().x).toHaveBeenCalled()`).
  {
    files: ['src/renderer/**/*.{ts,tsx}'],
    ignores: ['src/renderer/**/__tests__/**'],
    plugins: {
      [BRIDGE]: { rules: { 'method-value': builtinRules.get('no-restricted-syntax') } },
    },
    rules: {
      [`${BRIDGE}/method-value`]: ['error', ...BRIDGE_METHOD_VALUE_RULES],
    },
  },
  // Web Storage and setInterval only in platform/ (storage, clock).
  {
    files: ['src/renderer/**/*.{ts,tsx}'],
    ignores: [...PLATFORM_FILES, 'src/renderer/**/__tests__/**'],
    plugins: {
      [PLATFORM]: { rules: { only: builtinRules.get('no-restricted-syntax') } },
    },
    rules: {
      [`${PLATFORM}/only`]: ['error', ...PLATFORM_ONLY_RULES],
    },
  },
  // A link reaches the OS or a new window only through its owner (selectors.mjs).
  {
    files: ['src/**/*.{ts,tsx}'],
    plugins: {
      [LINKS]: {
        rules: Object.fromEntries(
          Object.keys(LINK_DOOR_OWNERS).map((door) => [
            door,
            builtinRules.get('no-restricted-syntax'),
          ]),
        ),
      },
    },
  },
  ...Object.entries(LINK_DOOR_OWNERS).map(([door, { files }]) => ({
    files: ['src/**/*.{ts,tsx}'],
    ignores: [...files, 'src/**/__tests__/**'],
    rules: { [`${LINKS}/${door}`]: ['error', linkDoorRule(door)] },
  })),
);
