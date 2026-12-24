import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

// An index.ts of a feature, a store or a ui layer is Node-safe: a store
// test or a boot module that imports it loads no module that needs a browser.
// Each is imported here under Node with every browser-only package the
// renderer imports mocked to throw on load. A static rule could not hold this:
// the resolver takes a package's types first, so Monaco and xterm resolve to
// declarations it cannot tell from a load.

const ROOT = resolve(__dirname, '../../..');
const RENDERER = join(ROOT, 'src/renderer');
const BROWSER_ONLY = /^(monaco-editor|@monaco-editor\/|@xterm\/(?!headless)|sonner)/;
const NODE_SAFE_INDEX =
  /^src\/renderer\/((features|state)\/[^/]+|ui\/(primitives|components|blocks|hooks))\/index\.ts$/;

const sources = (readdirSync(RENDERER, { recursive: true }) as string[])
  .map((f) => relative(ROOT, join(RENDERER, f)).split(sep).join('/'))
  .filter((f) => /\.tsx?$/.test(f) && !/(^|\/)__tests__\//.test(f));

/** Every browser-only specifier a renderer file imports, statically or dynamically. */
const browserOnly = [
  ...new Set(
    sources.flatMap((f) =>
      [...readFileSync(join(ROOT, f), 'utf8').matchAll(/(?:from|import\()\s*['"]([^'"]+)['"]/g)]
        .flatMap((m) => (m[1] ? [m[1]] : []))
        .filter((s) => BROWSER_ONLY.test(s)),
    ),
  ),
];

const indexes = sources.filter((f) => NODE_SAFE_INDEX.test(f)).sort();
let loaded: string[];

beforeEach(() => {
  vi.resetModules();
  loaded = [];
  for (const name of browserOnly) {
    vi.doMock(name, () => {
      loaded.push(name);
      throw new Error(`loaded ${name}`);
    });
  }
});

afterEach(() => {
  for (const name of browserOnly) vi.doUnmock(name);
});

describe('the Node-safe indexes', () => {
  it('finds the browser-only packages and the indexes', () => {
    expect(browserOnly).toEqual(
      expect.arrayContaining(['sonner', 'monaco-editor', '@xterm/xterm']),
    );
    expect(indexes).toEqual(
      expect.arrayContaining([
        'src/renderer/features/editor/index.ts',
        'src/renderer/state/ui/index.ts',
        'src/renderer/ui/primitives/index.ts',
        'src/renderer/ui/blocks/index.ts',
      ]),
    );
  });

  it.each(indexes)('%s loads under Node with no browser-only module', async (file) => {
    await expect(import(`${ROOT.split(sep).join('/')}/${file}`)).resolves.toBeDefined();
    expect(loaded).toEqual([]);
  });

  it('would see one: ui/primitives/browser loads sonner', async () => {
    await expect(import('@renderer/ui/primitives/browser')).rejects.toThrow();
    expect(loaded).toEqual(['sonner']);
  });
});
