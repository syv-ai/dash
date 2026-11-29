import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A layer index is Node-safe (D15): a store test or a boot module that imports
// one loads no module that needs a browser. Each is mocked to note its load.
const BROWSER_ONLY = ['sonner', 'monaco-editor', '@xterm/xterm'];
let loaded: string[];

beforeEach(() => {
  vi.resetModules();
  loaded = [];
  for (const name of BROWSER_ONLY) {
    vi.doMock(name, () => {
      loaded.push(name);
      return {};
    });
  }
});

afterEach(() => {
  for (const name of BROWSER_ONLY) vi.doUnmock(name);
});

describe('the ui layer indexes under Node', () => {
  it('importing ui/primitives under Node loads no sonner', async () => {
    await import('@renderer/ui/primitives');
    expect(loaded).toEqual([]);
  });

  it('importing ui/components, ui/blocks or ui/hooks loads no browser-only module', async () => {
    await import('@renderer/ui/components');
    await import('@renderer/ui/blocks');
    await import('@renderer/ui/hooks');
    expect(loaded).toEqual([]);
  });

  it('would see one: ui/browser loads sonner', async () => {
    await import('@renderer/ui/browser');
    expect(loaded).toContain('sonner');
  });
});
