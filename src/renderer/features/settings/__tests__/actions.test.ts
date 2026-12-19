import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { toast } from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';
import { browseCustomIde } from '../actions';

vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));

const IDE = { path: '/usr/bin/old', args: ['--wait'] };

beforeEach(() => {
  vi.mocked(toast.error).mockClear();
  useSettings.setState({ customIDE: IDE });
});

describe('browseCustomIde', () => {
  it('browseCustomIde toasts the error and leaves state unchanged on failure', async () => {
    vi.stubGlobal('window', {
      electronAPI: makeElectronApiMock({
        'app:pickExecutable': vi.fn(() => Promise.resolve({ success: false, error: 'No picker' })),
      }),
    });
    await browseCustomIde();
    expect(toast.error).toHaveBeenCalledWith('No picker');
    expect(useSettings.getState().customIDE).toEqual(IDE);
  });

  it('sets the picked path and keeps the arguments', async () => {
    vi.stubGlobal('window', {
      electronAPI: makeElectronApiMock({
        'app:pickExecutable': vi.fn(() => Promise.resolve({ success: true, data: '/usr/bin/new' })),
      }),
    });
    await browseCustomIde();
    expect(useSettings.getState().customIDE).toEqual({ path: '/usr/bin/new', args: ['--wait'] });
  });
});
