import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  makeElectronApiMock,
  installWindow,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { Project } from '@shared/types';
// Transforms the graph at collection, which no test's timeout bounds.
import '@renderer/features/projects/dialogFlows';

// The flows import projectsStore, which statically imports these renderer-only modules
// that won't load under the node test env — stub them just like projectsStore.test.ts.
vi.mock('@renderer/features/terminal/engine/SessionRegistry', () => ({
  sessionRegistry: {
    dispose: vi.fn(),
    disposeTaskServices: vi.fn(),
    restartAllForTask: vi.fn(),
  },
}));
const toastFailure = vi.hoisted(() => vi.fn());
vi.mock('@renderer/platform/toast', () => ({
  toast: {
    info: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
    failure: toastFailure,
  },
}));
vi.mock('@renderer/platform/sounds', () => ({
  playPeonSound: vi.fn(),
  playNotificationSound: vi.fn(),
}));

const proj = (id: string, over: Partial<Project> = {}): Project =>
  ({
    id,
    name: id,
    path: `/p/${id}`,
    isGitRepo: true,
    gitRemote: null,
    gitBranch: 'main',
    ...over,
  }) as Project;

// Re-import after mocks/window so the modules read the stubbed window at first use.
async function freshStores() {
  vi.resetModules();
  const { useUi } = await import('@renderer/state/ui');
  const { useProjects } = await import('@renderer/state/projects');
  const projectFlows = await import('@renderer/features/projects/dialogFlows');
  return { useUi, useProjects, ...projectFlows };
}

describe('finishProjectCreation', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  it('loads projects, activates the new one, flags it for scroll, and closes the modal', async () => {
    const saved = proj('newid', { name: 'new', path: '/p/new' });
    api['project:list'] = vi.fn(() => Promise.resolve({ success: true, data: [saved] }));

    const { useUi, useProjects, finishProjectCreation } = await freshStores();
    useUi.getState().setShowAddProjectModal(true);
    await finishProjectCreation('newid');

    expect(useProjects.getState().activeProjectId).toBe('newid');
    expect(useProjects.getState().activeTaskId).toBeNull();
    expect(useProjects.getState().justCreatedProjectId).toBe('newid');
    expect(useUi.getState().showAddProjectModal).toBe(false);
    expect(useUi.getState().adoSetup).toBeNull();
  });

  it('prompts ADO setup when the new project has an Azure DevOps remote', async () => {
    const remote = 'https://dev.azure.com/org/proj/_git/repo';
    const saved = proj('adoid', { name: 'repo', path: '/p/repo', gitRemote: remote });
    api['project:list'] = vi.fn(() => Promise.resolve({ success: true, data: [saved] }));

    const { useUi, finishProjectCreation } = await freshStores();
    await finishProjectCreation('adoid');

    expect(useUi.getState().adoSetup).toEqual({
      projectId: 'adoid',
      organizationUrl: 'https://dev.azure.com/org',
      project: 'proj',
    });
  });
});

describe('delete confirmations', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  it('confirmDeleteProject deletes the project it is given and clears the target', async () => {
    const { useUi, useProjects, confirmDeleteProject } = await freshStores();
    const deleteProject = vi.fn(() => Promise.resolve(true));
    useProjects.setState({ deleteProject });
    const p = proj('p1');
    useUi.getState().setDeleteProjectTarget(p);

    const options = { deleteWorktreeDirs: true } as never;
    await confirmDeleteProject(p, options);

    expect(deleteProject).toHaveBeenCalledWith(p, options);
    expect(useUi.getState().deleteProjectTarget).toBeNull();
  });

  it('a project delete main refuses leaves the dialog open, with its toast', async () => {
    api['project:delete'] = vi.fn(() => Promise.resolve({ success: false, error: 'in use' }));
    const { useUi, confirmDeleteProject } = await freshStores();
    const p = proj('p1');
    useUi.getState().setDeleteProjectTarget(p);

    await confirmDeleteProject(p, {} as never);

    expect(toastFailure).toHaveBeenCalledWith(
      'Failed to delete project',
      expect.objectContaining({ message: 'in use' }),
    );
    expect(useUi.getState().deleteProjectTarget).toBe(p);
  });
});
