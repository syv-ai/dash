import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  makeElectronApiMock,
  installWindow,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { Task } from '@shared/types';
// Transforms the graph at collection, which no test's timeout bounds.
import '../dialogFlows';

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
  const { useUi } = await import('@renderer/state/ui');
  const { useProjects } = await import('@renderer/state/projects');
  const flows = await import('../dialogFlows');
  return { useUi, useProjects, ...flows };
}

describe('confirmDeleteTask', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  it('deletes the task it is given and clears the target', async () => {
    const { useUi, useProjects, confirmDeleteTask } = await freshStores();
    const deleteTask = vi.fn(() => Promise.resolve(true));
    useProjects.setState({ deleteTask });
    const shown = task('t1', 'p1');
    useUi.getState().setDeleteTaskTarget(shown);

    const options = {
      deleteWorktreeDir: true,
      deleteLocalBranch: false,
      deleteRemoteBranch: false,
    };
    await confirmDeleteTask(shown, options);

    expect(deleteTask).toHaveBeenCalledWith(shown, options);
    expect(useUi.getState().deleteTaskTarget).toBeNull();
  });

  it('a delete main refuses leaves the dialog open, with its toast', async () => {
    api['task:delete'] = vi.fn(() => Promise.resolve({ success: false, error: 'worktree locked' }));
    const { useUi, confirmDeleteTask } = await freshStores();
    const shown = task('t1', 'p1');
    useUi.getState().setDeleteTaskTarget(shown);

    await confirmDeleteTask(shown);

    expect(toastFailure).toHaveBeenCalledWith(
      'Failed to delete task',
      expect.objectContaining({ message: 'worktree locked' }),
    );
    expect(useUi.getState().deleteTaskTarget).toBe(shown);
  });

  it('a finished delete leaves a dialog since opened for another task alone', async () => {
    const { useUi, useProjects, confirmDeleteTask } = await freshStores();
    useProjects.setState({ deleteTask: vi.fn(() => Promise.resolve(true)) });
    const next = task('t2', 'p1');
    useUi.getState().setDeleteTaskTarget(next);

    await confirmDeleteTask(task('t1', 'p1'));

    expect(useUi.getState().deleteTaskTarget).toBe(next);
  });
});
