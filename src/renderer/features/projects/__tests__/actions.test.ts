import { describe, expect, it, vi } from 'vitest';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { addProjectFolder } from '../actions';

describe('addProjectFolder', () => {
  it('saves the folder with git as detected and resolves with its id', async () => {
    const api = makeElectronApiMock({
      detectGit: vi.fn(() =>
        Promise.resolve({ success: true, data: { isGitRepo: true, remote: 'r', branch: 'main' } }),
      ),
      saveProject: vi.fn(() => Promise.resolve({ success: true, data: { id: 'p1' } })),
    });
    vi.stubGlobal('window', { electronAPI: api });
    await expect(addProjectFolder('/code/app', 'app')).resolves.toBe('p1');
    expect(api.saveProject).toHaveBeenCalledWith({
      name: 'app',
      path: '/code/app',
      isGitRepo: true,
      gitRemote: 'r',
      gitBranch: 'main',
    });
  });

  it("throws main's error when the save fails, for the dialog to show", async () => {
    vi.stubGlobal('window', {
      electronAPI: makeElectronApiMock({
        saveProject: vi.fn(() => Promise.resolve({ success: false, error: 'Disk full' })),
      }),
    });
    await expect(addProjectFolder('/code/app', 'app')).rejects.toThrow('Disk full');
  });
});
