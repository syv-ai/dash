import { describe, it, expect } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);
const ROOT = resolve(__dirname, '../../..');
const layers = require('../layers.cjs') as {
  classify(file: string): string | null;
  allowed(
    from: string,
    to: string,
    opts?: { typeOnly?: boolean },
  ): { ok: true } | { ok: false; rule: string; hint: string };
  toDepcruiseRules(): { name: string }[];
  TYPE_DEPS: string[];
};
const { classify, allowed } = layers;

const notOk = (r: ReturnType<typeof allowed>) => {
  if (r.ok) throw new Error('expected a violation');
  return r;
};

describe('classify', () => {
  it('places a file by its folder', () => {
    expect(classify('src/renderer/ui/primitives/button.tsx')).toBe('r-ui:primitives');
    expect(classify('src/main/services/git/index.ts')).toBe('main-service:git');
    expect(classify('src/renderer/state/settings/settingsStore.ts')).toBe('r-state:settings');
    expect(classify('src/renderer/features/editor/store.ts')).toBe('r-feature:editor');
    expect(classify('src/shared/ipc/events.ts')).toBe('shared-ipc');
    expect(classify('src/main/main.ts')).toBe('main-root');
    expect(classify('src/main/preload.ts')).toBe('preload');
  });

  it('lets the more specific spec win', () => {
    expect(classify('src/main/control/capabilities/appDeps.ts')).toBe('main-control:appDeps');
    expect(classify('src/main/services/claude/update/ClaudeUpdateService.ts')).toBe(
      'main-service:claude/update',
    );
  });

  it('places a test with its subject', () => {
    expect(classify('src/main/services/session/__tests__/shellPty.mirror.test.ts')).toBe(
      'main-service:session',
    );
    expect(classify('src/main/__tests__/preload.test.ts')).toBe('preload');
  });

  it('places every source file under src/ in exactly one layer', () => {
    const files = execFileSync('git', ['ls-files', 'src'], { cwd: ROOT, encoding: 'utf8' })
      .split('\n')
      .filter((f) => /\.[cm]?[jt]sx?$/.test(f));
    expect(files.length).toBeGreaterThan(1000);
    expect(files.filter((f) => classify(f) === null)).toEqual([]);
  });
});

describe('allowed', () => {
  it('keeps a ui block off the stores, pointing at its props', () => {
    const r = notOk(
      allowed(
        'src/renderer/ui/blocks/ToastView.tsx',
        'src/renderer/state/settings/settingsStore.ts',
      ),
    );
    expect(r.rule).toBe('layer:r-ui:blocks');
    expect(r.hint).toMatch(/takes its data as props/);
  });

  it('keeps a service off the control API', () => {
    const r = notOk(
      allowed('src/main/services/session/TaskSessionService.ts', 'src/main/control/taskAccess.ts'),
    );
    expect(r.rule).toBe('layer:main-service:session');
  });

  it('lets the preload import types only', () => {
    expect(allowed('src/main/preload.ts', 'src/shared/ipc/events.ts', { typeOnly: true })).toEqual({
      ok: true,
    });
    expect(notOk(allowed('src/main/preload.ts', 'src/shared/ipc/events.ts')).rule).toBe(
      'type-only:preload',
    );
  });

  it('keeps the IPC contract’s values (zod) out of the renderer', () => {
    const contract = 'src/shared/ipc/contracts/index.ts';
    expect(classify(contract)).toBe('shared-ipc:contracts');
    expect(allowed('src/main/ipc/watchIpc.ts', contract).ok).toBe(true);
    expect(allowed('src/renderer/platform/ipc.ts', contract, { typeOnly: true }).ok).toBe(true);
    expect(notOk(allowed('src/renderer/platform/ipc.ts', contract)).rule).toBe(
      'type-only:r-platform',
    );
    expect(notOk(allowed('src/shared/ipc/bridge.ts', contract)).rule).toBe('type-only:shared-ipc');
  });

  it('allows an index-only target through its index and names the index otherwise', () => {
    expect(allowed('src/main/ipc/gitIpc.ts', 'src/main/services/git/index.ts').ok).toBe(true);
    const r = notOk(allowed('src/main/ipc/gitIpc.ts', 'src/main/services/git/gitStatus.ts'));
    expect(r.rule).toBe('deep:main-ipc');
    expect(r.hint).toContain('@main/services/git');
  });

  it('takes a feature’s views.ts as its surface beside index.ts', () => {
    const from = 'src/renderer/features/editor/EditorPane.tsx';
    expect(allowed(from, 'src/renderer/features/terminal/index.ts').ok).toBe(true);
    expect(allowed(from, 'src/renderer/features/terminal/views.ts').ok).toBe(true);
    expect(allowed(from, 'src/renderer/features/terminal/browser.ts').ok).toBe(true);
    const r = notOk(allowed(from, 'src/renderer/features/terminal/TerminalPane.tsx'));
    expect(r.rule).toBe('deep:r-feature:editor');
    expect(r.hint).toContain('views.ts');
  });

  it('lets ipc and the wizard import the db index, not its files', () => {
    expect(allowed('src/main/ipc/projectIpc.ts', 'src/main/db/index.ts').ok).toBe(true);
    expect(allowed('src/main/wizard/ports/index.ts', 'src/main/db/index.ts').ok).toBe(true);
    expect(notOk(allowed('src/main/ipc/projectIpc.ts', 'src/main/db/appDatabase.ts')).rule).toBe(
      'deep:main-ipc',
    );
  });

  it('lets control take service types from an index, and values only through appDeps', () => {
    const idx = 'src/main/services/session/index.ts';
    expect(allowed('src/main/control/capabilities/tasks.ts', idx, { typeOnly: true }).ok).toBe(
      true,
    );
    expect(notOk(allowed('src/main/control/capabilities/tasks.ts', idx)).rule).toBe(
      'type-only:main-control',
    );
    expect(
      notOk(
        allowed(
          'src/main/control/capabilities/tasks.ts',
          'src/main/services/session/taskInbox.ts',
          {
            typeOnly: true,
          },
        ),
      ).rule,
    ).toBe('deep:main-control');
    expect(notOk(allowed('src/main/control/index.ts', 'src/main/db/index.ts')).rule).toBe(
      'layer:main-control',
    );
    expect(allowed('src/main/control/capabilities/appDeps.ts', idx).ok).toBe(true);
  });

  it('refuses the renderer a main import under its own rule', () => {
    expect(notOk(allowed('src/renderer/App.tsx', 'src/main/main.ts')).rule).toBe(
      'no-renderer-to-main',
    );
  });

  it('lets the comment-positions model test, and no other renderer test, run main’s comments', () => {
    const model = 'src/renderer/features/comments/__tests__/commentPositions.model.test.ts';
    expect(classify(model)).toBe('comments-model-integration');
    expect(allowed(model, 'src/main/ipc/diffCommentsIpc.ts').ok).toBe(true);
    expect(allowed(model, 'src/main/services/comments/index.ts').ok).toBe(true);
    expect(notOk(allowed(model, 'src/main/services/git/index.ts')).rule).toBe(
      'layer:comments-model-integration',
    );
    expect(
      notOk(
        allowed(
          'src/renderer/features/comments/__tests__/commentsStore.test.ts',
          'src/main/services/comments/index.ts',
        ),
      ).rule,
    ).toBe('no-renderer-to-main');
  });

  it('keeps the conversation view apart: only the app, main.ts and the ipc name it', () => {
    const parts = [
      'src/renderer/features/conversation/index.ts',
      'src/main/services/conversation/index.ts',
      'src/main/claudeContract/screenReader/index.ts',
      'src/shared/conversation/panel.ts',
    ];
    const others = [
      'src/renderer/features/palette/store.ts',
      'src/main/services/tasks/taskLifecycle.ts',
      'src/main/claudeContract/check.ts',
      'src/shared/tasks.ts',
    ];
    for (const from of others) {
      expect(parts.filter((to) => allowed(from, to).ok)).toEqual([]);
    }
    expect(allowed('src/renderer/app/boot.ts', parts[0]!).ok).toBe(true);
    expect(allowed('src/main/main.ts', parts[1]!).ok).toBe(true);
    expect(allowed(parts[1]!, parts[2]!).ok).toBe(true);
  });

  it('keeps production code off tests', () => {
    expect(notOk(allowed('src/main/main.ts', 'src/main/__tests__/preload.test.ts')).rule).toBe(
      'not-to-test',
    );
    expect(
      allowed('src/main/__tests__/preload.test.ts', 'src/renderer/platform/__tests__/helpers/x.ts')
        .ok,
    ).toBe(true);
  });

  it('allows a module its own files and npm', () => {
    expect(allowed('src/main/ipc/gitIpc.ts', 'src/main/ipc/validate.ts').ok).toBe(true);
    expect(allowed('src/renderer/App.tsx', 'node_modules/react/index.js').ok).toBe(true);
  });
});

// The rules dependency-cruiser runs and `allowed` are generated from one table;
// prove they agree on every edge in the tree.
describe('toDepcruiseRules', () => {
  it('holds a feature’s index.ts and browser.ts off every feature view, however far away', () => {
    const rules = layers.toDepcruiseRules() as {
      name: string;
      from: { path?: string };
      to: { path?: string; reachable?: boolean };
    }[];
    const rule = (name: string) => rules.find((r) => r.name === name)!;
    for (const [name, surface] of [
      ['no-tsx-in-index', 'src/renderer/features/tasks/index.ts'],
      ['no-tsx-in-browser', 'src/renderer/features/tasks/browser.ts'],
    ] as const) {
      const { from, to } = rule(name);
      expect(to.reachable).toBe(true);
      expect(new RegExp(from.path!).test(surface)).toBe(true);
      expect(new RegExp(to.path!).test('src/renderer/features/tasks/TaskModal.tsx')).toBe(true);
      // ui's layers are .tsx throughout and their indexes load under Node: not a view of a feature.
      expect(new RegExp(to.path!).test('src/renderer/ui/primitives/button.tsx')).toBe(false);
    }
  });

  it('lets a views.ts re-export components only', () => {
    const { from, to } = (
      layers.toDepcruiseRules() as {
        name: string;
        from: { path: string };
        to: { pathNot: string };
      }[]
    ).find((r) => r.name === 'views-are-components')!;
    expect(new RegExp(from.path).test('src/renderer/features/tasks/views.ts')).toBe(true);
    expect(new RegExp(to.pathNot).test('src/renderer/features/tasks/TaskModal.tsx')).toBe(true);
    expect(new RegExp(to.pathNot).test('src/renderer/features/tasks/autoSleep.ts')).toBe(false);
  });

  it('flags exactly the edges allowed() refuses', () => {
    // The CLI, as `pnpm lint:boundaries` runs it, minus the baseline.
    // It exits non-zero on the violations it reports, so read stdout either way.
    const { stdout: json } = spawnSync(
      process.execPath,
      [
        'node_modules/dependency-cruiser/bin/dependency-cruiser.mjs',
        'src',
        '--config',
        '.dependency-cruiser.cjs',
        '--output-type',
        'json',
      ],
      { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 },
    );
    const result = JSON.parse(json) as {
      modules: {
        source: string;
        dependencies: { resolved: string; dependencyTypes: string[]; rules?: { name: string }[] }[];
      }[];
    };
    const boundary = /^(layer:|deep:|type-only:|sealed:|no-renderer-to-main$|not-to-test$)/;
    const mismatches: string[] = [];
    let edges = 0;
    for (const m of result.modules) {
      if (!m.source.startsWith('src/')) continue;
      for (const d of m.dependencies) {
        if (!d.resolved.startsWith('src/')) continue;
        edges++;
        const typeOnly = d.dependencyTypes.some((t) => layers.TYPE_DEPS.includes(t));
        const verdict = allowed(m.source, d.resolved, { typeOnly });
        const flagged = (d.rules ?? []).map((r) => r.name).filter((n) => boundary.test(n));
        const expected = verdict.ok ? [] : [verdict.rule];
        if (flagged.join() !== expected.join()) {
          mismatches.push(`${m.source} → ${d.resolved}: cruiser ${flagged} vs allowed ${expected}`);
        }
      }
    }
    expect(edges).toBeGreaterThan(3000);
    expect(mismatches).toEqual([]);
  }, 60_000);
});
