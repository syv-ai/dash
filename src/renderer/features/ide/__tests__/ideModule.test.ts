import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { runInit } from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';
import { ideModule } from '../module';
import { useIdes } from '../ideStore';

let api: ReturnType<typeof makeElectronApiMock> & Record<string, ReturnType<typeof vi.fn>>;
const initial = useSettings.getState();
let stop: (() => void) | null = null;

beforeEach(() => {
  useSettings.setState(initial, true);
  useIdes.setState({ available: [] });
  api = makeElectronApiMock() as typeof api;
  vi.stubGlobal('window', { electronAPI: api });
});
afterEach(() => {
  stop?.();
  stop = null;
  vi.unstubAllGlobals();
});

describe('ideModule (self-heal an uninstalled IDE)', () => {
  const detect = async (stored: string, installed: string[]) => {
    useSettings.getState().setPreferredIDE(stored);
    const data = installed.map((id) => ({ id, label: id }));
    api['app:detectAvailableIDEs'] = vi.fn(() => Promise.resolve({ success: true, data }));
    stop = runInit(ideModule.init);
    await vi.waitFor(() => expect(useIdes.getState().available).toEqual(data));
    return useSettings.getState().preferredIDE;
  };

  it('lists the installed IDEs and keeps an installed choice', async () => {
    expect(await detect('cursor', ['vscode', 'cursor'])).toBe('cursor');
  });

  it('falls back to auto when the chosen IDE is gone', async () => {
    expect(await detect('zed', ['vscode', 'cursor'])).toBe('auto');
  });

  it('never touches auto or custom', async () => {
    expect(await detect('auto', [])).toBe('auto');
    expect(await detect('custom', [])).toBe('custom');
  });

  it('a refused detection keeps the stored choice', async () => {
    useSettings.getState().setPreferredIDE('zed');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    api['app:detectAvailableIDEs'] = vi.fn(() => Promise.resolve({ success: false, error: 'x' }));
    stop = runInit(ideModule.init);
    await vi.waitFor(() => expect(warn).toHaveBeenCalledOnce());
    expect(useSettings.getState().preferredIDE).toBe('zed');
    warn.mockRestore();
  });
});
