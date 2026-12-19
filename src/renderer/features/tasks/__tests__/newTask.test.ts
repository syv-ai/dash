import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '@shared/types';
import type { PullRequest } from '@shared/pr';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { useProjects } from '@renderer/state/projects';
import { useUi } from '@renderer/state/ui';
import { openNewTask, usePrPick } from '@renderer/features/tasks';

vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));
vi.mock('@renderer/platform/sounds', () => ({ playPeonSound: vi.fn() }));

let api: ReturnType<typeof makeElectronApiMock> & Record<string, ReturnType<typeof vi.fn>>;
const pr = { number: 7, headRefName: 'feat', title: 'Feat' } as PullRequest;

beforeEach(() => {
  usePrPick.setState({ pick: null });
  useUi.setState({ showTaskModal: false });
  useProjects.setState({ projects: [{ id: 'p', path: '/repo' } as Project] });
  api = makeElectronApiMock({
    'workspaceConfig:read': vi.fn(() => Promise.resolve({ success: true, data: null })),
    'pr:prepareBranch': vi.fn(() =>
      Promise.resolve({ success: true, data: { branch: 'pr/7', checkedOut: false } }),
    ),
  }) as typeof api;
  vi.stubGlobal('window', { electronAPI: api });
});

describe('openNewTask', () => {
  it("opening from a PR starts preparing its head in the project's folder", async () => {
    await openNewTask('p', { pr, review: false });
    expect(api['pr:prepareBranch']).toHaveBeenCalledWith({
      projectId: 'p',
      cwd: '/repo',
      number: 7,
      headRefName: 'feat',
    });
    expect(usePrPick.getState().pick?.pr).toBe(pr);
  });

  it('opening without a PR leaves no pick from an earlier opening', async () => {
    usePrPick.setState({ pick: { projectId: 'p', pr, status: 'preparing' } });
    await openNewTask('p');
    expect(usePrPick.getState().pick).toBeNull();
  });
});
