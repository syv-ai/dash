import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import { runInit } from '@renderer/platform';
// Transforms the graph at collection, which no test's timeout bounds.
import '../openInIde';

afterEach(() => resetWindow());

/** Open-in-IDE after a boot over `stored` (raw storage names and values). */
async function openWith(stored: Record<string, string>) {
  const openInIDE = vi.fn((_args: unknown) => Promise.resolve({ success: true, data: null }));
  const storage = installWindow(makeElectronApiMock({ 'app:openInIDE': openInIDE }));
  for (const [name, value] of Object.entries(stored)) storage.setItem(name, value);
  vi.resetModules();
  const { settingsModule } = await import('@renderer/state/settings');
  const { openInIde } = await import('../openInIde');
  const stop = runInit(settingsModule.init);
  await openInIde('/wt');
  stop();
  return openInIDE.mock.calls[0]?.[0];
}

describe('openInIde', () => {
  it('opens the IDE stored under preferredIDE and customIDE, through the settings', async () => {
    const custom = { path: '/bin/ide', args: ['--open', '{path}'] };
    expect(await openWith({ preferredIDE: 'custom', customIDE: JSON.stringify(custom) })).toEqual({
      folderPath: '/wt',
      ide: 'custom',
      customCommand: custom,
    });
  });

  it('opens the first detected IDE when none is stored, with no custom command', async () => {
    expect(await openWith({})).toEqual({
      folderPath: '/wt',
      ide: 'auto',
      customCommand: undefined,
    });
  });
});
