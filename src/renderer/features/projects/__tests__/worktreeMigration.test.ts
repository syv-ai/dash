import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import { runInit } from '@renderer/platform';
import { useProjects } from '@renderer/state/projects';
import type { Project } from '@shared/types';
import {
  WORKTREE_MIGRATION_DISMISSED,
  useWorktreeMigration,
  worktreeMigrationModule,
} from '../worktreeMigration';

vi.mock('@renderer/platform/toast', () => ({ toast: { error: vi.fn() } }));
vi.mock('@renderer/platform/sounds', () => ({ playPeonSound: vi.fn() }));

const plan = [{ projectId: 'p1' }];
let api: ReturnType<typeof makeElectronApiMock> & Record<string, ReturnType<typeof vi.fn>>;
let stop: () => void;
let storage: ReturnType<typeof installWindow>;

beforeEach(() => {
  api = makeElectronApiMock() as typeof api;
  api.worktreeMigrationPlan = vi.fn(() => Promise.resolve({ success: true, data: plan }));
  storage = installWindow(api);
  useWorktreeMigration.setState({ plan: null });
  useProjects.setState({ projects: [{ id: 'p1' }, { id: 'p2' }] as Project[], tasksByProject: {} });
});
afterEach(() => {
  stop();
  resetWindow();
});

describe('worktreeMigrationModule', () => {
  it('asks once, after every project has loaded its tasks', async () => {
    stop = runInit(worktreeMigrationModule.init);
    useProjects.setState({ tasksByProject: { p1: [] } });
    expect(api.worktreeMigrationPlan).not.toHaveBeenCalled();
    useProjects.setState({ tasksByProject: { p1: [], p2: [] } });
    useProjects.setState({ tasksByProject: { p1: [], p2: [] } });
    expect(api.worktreeMigrationPlan).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(useWorktreeMigration.getState().plan).toEqual(plan));
  });

  it('never asks once the person ticked "Don\'t ask again"', () => {
    storage.setItem(WORKTREE_MIGRATION_DISMISSED.name, '1');
    stop = runInit(worktreeMigrationModule.init);
    useProjects.setState({ tasksByProject: { p1: [], p2: [] } });
    expect(api.worktreeMigrationPlan).not.toHaveBeenCalled();
  });

  it('a plan that lands after teardown shows nothing', async () => {
    let answer!: (resp: unknown) => void;
    api.worktreeMigrationPlan = vi.fn(() => new Promise((resolve) => (answer = resolve)));
    stop = runInit(worktreeMigrationModule.init);
    useProjects.setState({ tasksByProject: { p1: [], p2: [] } });
    stop();
    answer({ success: true, data: plan });
    await Promise.resolve();
    await Promise.resolve();
    expect(useWorktreeMigration.getState().plan).toBeNull();
  });
});
