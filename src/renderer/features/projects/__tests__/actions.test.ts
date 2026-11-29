import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '@shared/types';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { toast } from '@renderer/platform';
import { useProjects } from '@renderer/state/projects';
import { addProjectFolder, refreshProjectGit } from '../actions';

vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));

const loadProjects = vi.fn(() => Promise.resolve());
beforeEach(() => {
  vi.mocked(toast.error).mockClear();
  loadProjects.mockClear();
  useProjects.setState({ loadProjects });
});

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

describe('refreshProjectGit', () => {
  const project = { id: 'p1', name: 'app', path: '/code/app', isGitRepo: false } as Project;

  it('saves the project as a git repo when detection fails, then reloads the list', async () => {
    const api = makeElectronApiMock({
      detectGit: vi.fn(() => Promise.resolve({ success: false, error: 'no' })),
      saveProject: vi.fn(() => Promise.resolve({ success: true, data: project })),
    });
    vi.stubGlobal('window', { electronAPI: api });
    await refreshProjectGit(project);
    expect(api.saveProject).toHaveBeenCalledWith({
      ...project,
      isGitRepo: true,
      gitRemote: null,
      gitBranch: null,
    });
    expect(loadProjects).toHaveBeenCalledOnce();
  });

  it('refreshProjectGit toasts the error and leaves state unchanged on failure', async () => {
    vi.stubGlobal('window', {
      electronAPI: makeElectronApiMock({
        saveProject: vi.fn(() => Promise.resolve({ success: false, error: 'Disk full' })),
      }),
    });
    await refreshProjectGit(project);
    expect(toast.error).toHaveBeenCalledWith('Disk full');
    expect(loadProjects).not.toHaveBeenCalled();
  });
});
