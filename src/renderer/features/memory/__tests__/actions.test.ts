import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { toast } from '@renderer/platform';
import { deleteMemory } from '../actions';

vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));

beforeEach(() => vi.mocked(toast.error).mockClear());

describe('deleteMemory', () => {
  it('deleteMemory toasts the error and leaves state unchanged on failure', async () => {
    const memoryDelete = vi.fn(() => Promise.resolve({ success: false, error: 'In use' }));
    const api = makeElectronApiMock({ memoryDelete });
    vi.stubGlobal('window', { electronAPI: api });
    await deleteMemory('/code/app', 'note.md');
    expect(memoryDelete).toHaveBeenCalledWith({ projectPath: '/code/app', file: 'note.md' });
    expect(toast.error).toHaveBeenCalledWith('In use');
  });

  it('toasts the fallback when the call itself throws', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('window', {
      electronAPI: makeElectronApiMock({
        memoryDelete: vi.fn(() => Promise.reject(new Error('gone'))),
      }),
    });
    await deleteMemory('/code/app', 'note.md');
    expect(toast.error).toHaveBeenCalledWith('Could not delete the memory');
  });
});
