import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project, Task } from '@shared/types';
import type { PullRequest } from '@shared/pr';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { adoConfigured, knownBranches, useProjects } from '@renderer/state/projects';
import { useUi } from '@renderer/state/ui';
import { openNewTask, usePrPick } from '@renderer/features/tasks';

vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));
vi.mock('@renderer/platform/sounds', () => ({ playPeonSound: vi.fn() }));

let api: ReturnType<typeof makeElectronApiMock> & Record<string, ReturnType<typeof vi.fn>>;
const known = { branches: [{ name: 'main', ref: 'main' }], defaultBranch: null };
const pr = { number: 7, headRefName: 'feat', title: 'Feat' } as PullRequest;

beforeEach(() => {
  usePrPick.setState({ pick: null });
  useUi.setState({ showTaskModal: false });
  useProjects.setState({ projects: [{ id: 'p', path: '/repo' } as Project] });
  api = makeElectronApiMock({
    'workspaceConfig:read': vi.fn(() => Promise.resolve({ success: true, data: null })),
    'ado:checkConfigured': vi.fn(() => Promise.resolve({ success: true, data: true })),
    'git:listKnownBranches': vi.fn(() => Promise.resolve({ success: true, data: known })),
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

  describe('for another project than the open task’s', () => {
    const stored = new Map<string, string>();
    beforeEach(() => {
      stored.clear();
      vi.stubGlobal('window', {
        electronAPI: api,
        localStorage: {
          getItem: (key: string) => stored.get(key) ?? null,
          setItem: (key: string, value: string) => stored.set(key, value),
          removeItem: (key: string) => stored.delete(key),
        },
      });
      useProjects.setState({
        projects: [
          { id: 'p', path: '/repo' } as Project,
          { id: 'q', path: '/other', isGitRepo: true } as Project,
        ],
        tasksByProject: { p: [{ id: 't', projectId: 'p' } as Task], q: [] },
      });
      useProjects.getState().selectTask('p', 't');
    });

    it('leaves that task open, and stored for a reload, once cancelled', async () => {
      const before = new Map(stored);
      await openNewTask('q');
      expect(useUi.getState()).toMatchObject({ showTaskModal: true, taskModalProjectId: 'q' });
      useUi.getState().setShowTaskModal(false);
      expect(useProjects.getState()).toMatchObject({ activeProjectId: 'p', activeTaskId: 't' });
      expect(stored).toEqual(before);
    });

    it('reads the branches and Azure DevOps sign-in of the project it opens for, afresh', async () => {
      adoConfigured.set('q', false);
      await openNewTask('q');
      await vi.waitFor(() => expect(adoConfigured.get('q').data).toBe(true));
      await vi.waitFor(() => expect(knownBranches.get('/other').data).toEqual(known));
      expect(api['ado:checkConfigured']).not.toHaveBeenCalledWith('p', false);
    });
  });
});
