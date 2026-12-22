import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  makeElectronApiMock,
  installWindow,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { Project, Task } from '@shared/types';
// Transforms the graph at collection, which no test's timeout bounds.
import '../uiStore';

// uiStore imports projectsStore, which statically imports these renderer-only modules
// that won't load under the node test env — stub them just like projectsStore.test.ts.
vi.mock('@renderer/features/terminal/engine/SessionRegistry', () => ({
  sessionRegistry: {
    dispose: vi.fn(),
    disposeTaskServices: vi.fn(),
    restartAllForTask: vi.fn(),
  },
}));
vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() },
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
const task = (id: string, projectId: string, over: Partial<Task> = {}): Task =>
  ({
    id,
    projectId,
    name: id,
    branch: 'b',
    path: `/p/${projectId}/${id}`,
    useWorktree: true,
    archivedAt: null,
    ...over,
  }) as Task;

// Re-import after mocks/window so the modules read the stubbed window at first use.
async function freshStores() {
  vi.resetModules();
  const { useUi } = await import('../uiStore');
  const { useProjects } = await import('@renderer/state/projects');
  return { useUi, useProjects };
}

describe('uiStore setters', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  it('plain setters update their field', async () => {
    const { useUi } = await freshStores();
    useUi.getState().setShowTaskModal(true);
    expect(useUi.getState().showTaskModal).toBe(true);

    const t = task('t1', 'p1');
    useUi.getState().setDeleteTaskTarget(t);
    expect(useUi.getState().deleteTaskTarget).toBe(t);

    useUi.getState().setRemoteControlModalPtyId('pty-9');
    expect(useUi.getState().remoteControlModalPtyId).toBe('pty-9');
  });

  it('closeSettings shuts what openSettings opened', async () => {
    const { useUi } = await freshStores();
    expect(useUi.getState().showSettings).toBe(false);
    useUi.getState().openSettings('links');
    useUi.getState().closeSettings();
    expect(useUi.getState().showSettings).toBe(false);
  });

  it('openSettings shows the page asked for, even over another page already open', async () => {
    const { useUi } = await freshStores();
    useUi.getState().openSettings();
    useUi.getState().setSettingsPage('ide');
    useUi.getState().openSettings('links');
    expect(useUi.getState()).toMatchObject({ showSettings: true, settingsPage: 'links' });
  });

  it('openSettings without a page opens on the first page, not the last one shown', async () => {
    const { useUi } = await freshStores();
    useUi.getState().openSettings('performance#sessions');
    useUi.getState().closeSettings();
    useUi.getState().openSettings();
    expect(useUi.getState()).toMatchObject({ showSettings: true, settingsPage: undefined });
  });

  it('setProjectSettingsTarget accepts a functional updater', async () => {
    const { useUi } = await freshStores();
    const p = proj('p1');
    useUi.getState().setProjectSettingsTarget(p);
    useUi
      .getState()
      .setProjectSettingsTarget((prev) =>
        prev?.id === 'p1' ? proj('p1', { name: 'renamed' }) : prev,
      );
    expect(useUi.getState().projectSettingsTarget?.name).toBe('renamed');
  });

  it('setTaskSettingsTarget accepts a functional updater', async () => {
    const { useUi } = await freshStores();
    const t = task('t1', 'p1');
    useUi.getState().setTaskSettingsTarget(t);
    useUi
      .getState()
      .setTaskSettingsTarget((prev) =>
        prev?.id === 't1' ? task('t1', 'p1', { name: 'renamed' }) : prev,
      );
    expect(useUi.getState().taskSettingsTarget?.name).toBe('renamed');
  });
});
