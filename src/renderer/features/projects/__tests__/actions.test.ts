import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '@shared/types';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { toast } from '@renderer/platform';
import { useProjects } from '@renderer/state/projects';
import { addProjectFolder, refreshProjectGit, renameProject } from '../actions';

vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn(), failure: vi.fn() },
}));

const loadProjects = vi.fn(() => Promise.resolve());
beforeEach(() => {
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.failure).mockClear();
  loadProjects.mockClear();
  useProjects.setState({ loadProjects });
});

describe('addProjectFolder', () => {
  it('saves the folder with git as detected and resolves with its id', async () => {
    const api = makeElectronApiMock({
      'git:detect': vi.fn(() =>
        Promise.resolve({ success: true, data: { isGitRepo: true, remote: 'r', branch: 'main' } }),
      ),
      'project:save': vi.fn(() => Promise.resolve({ success: true, data: { id: 'p1' } })),
    });
    vi.stubGlobal('window', { electronAPI: api });
    await expect(addProjectFolder('/code/app', 'app')).resolves.toBe('p1');
    expect(api['project:save']).toHaveBeenCalledWith({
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
        'project:save': vi.fn(() => Promise.resolve({ success: false, error: 'Disk full' })),
      }),
    });
    await expect(addProjectFolder('/code/app', 'app')).rejects.toThrow('Disk full');
  });
});

describe('refreshProjectGit', () => {
  const project = {
    id: 'p1',
    name: 'app',
    path: '/code/app',
    isGitRepo: false,
    baseRef: 'origin/old',
  } as Project;

  it('saves the project as a git repo when detection fails, then reloads the list', async () => {
    const api = makeElectronApiMock({
      'git:detect': vi.fn(() => Promise.resolve({ success: false, error: 'no' })),
      'project:save': vi.fn(() => Promise.resolve({ success: true, data: project })),
    });
    vi.stubGlobal('window', { electronAPI: api });
    await refreshProjectGit(project);
    expect(api['project:save']).toHaveBeenCalledWith({
      id: 'p1',
      name: 'app',
      path: '/code/app',
      isGitRepo: true,
      gitRemote: null,
      gitBranch: null,
    });
    expect(loadProjects).toHaveBeenCalledOnce();
  });

  it('refreshProjectGit toasts the error and leaves state unchanged on failure', async () => {
    vi.stubGlobal('window', {
      electronAPI: makeElectronApiMock({
        'project:save': vi.fn(() => Promise.resolve({ success: false, error: 'Disk full' })),
      }),
    });
    await refreshProjectGit(project);
    expect(toast.error).toHaveBeenCalledWith('Disk full');
    expect(loadProjects).not.toHaveBeenCalled();
  });
});

describe('renameProject', () => {
  const project = { id: 'p1', name: 'app', path: '/code/app', isGitRepo: true } as Project;
  const saving = (answer: object) =>
    vi.stubGlobal('window', {
      electronAPI: makeElectronApiMock({ 'project:save': vi.fn(() => Promise.resolve(answer)) }),
    });

  it('saves the name and reloads the list', async () => {
    saving({ success: true, data: { id: 'p1' } });
    await expect(renameProject(project, 'App')).resolves.toBe(true);
    expect(loadProjects).toHaveBeenCalledOnce();
    expect(toast.failure).not.toHaveBeenCalled();
  });

  it("sends only the name, so a git field main changed since the list loaded isn't written back", async () => {
    const save = vi.fn(() => Promise.resolve({ success: true, data: { id: 'p1' } }));
    vi.stubGlobal('window', { electronAPI: makeElectronApiMock({ 'project:save': save }) });
    const stale = { ...project, isGitRepo: false, gitRemote: null, gitBranch: null };
    await renameProject(stale, 'App');
    expect(save).toHaveBeenCalledWith({ id: 'p1', name: 'App', path: '/code/app' });
  });

  it('says why in a toast when main refuses, and reloads nothing', async () => {
    saving({ success: false, error: 'Disk full' });
    await expect(renameProject(project, 'App')).resolves.toBe(false);
    expect(toast.failure).toHaveBeenCalledWith(
      'Couldn’t rename the project',
      expect.objectContaining({ message: 'Disk full' }),
    );
    expect(loadProjects).not.toHaveBeenCalled();
  });
});
