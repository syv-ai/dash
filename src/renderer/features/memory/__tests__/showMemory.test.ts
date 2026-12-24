import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActivityError, ActivityInfo } from '@shared/activity';
import type { Project, Task } from '@shared/types';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { useProjects } from '@renderer/state/projects';
import { useRuntime } from '@renderer/state/runtime';
import { useUi } from '@renderer/state/ui';
import { showProjectMemory } from '../showMemory';

const task = (id: string, projectId = 'p') =>
  ({ id, name: id, projectId, archivedAt: null }) as Task;
const states = (by: Record<string, ActivityInfo['state']>) =>
  useRuntime.setState({
    taskActivity: Object.fromEntries(Object.entries(by).map(([id, state]) => [id, { state }])),
  });
const shown = () => {
  const { activeProjectId, activeTaskId } = useProjects.getState();
  const { memoryRequestTaskId, memoryRequestProjectId } = useUi.getState();
  return { activeProjectId, activeTaskId, memoryRequestTaskId, memoryRequestProjectId };
};

beforeEach(() => {
  vi.stubGlobal('window', {
    electronAPI: makeElectronApiMock({
      'task:lastActive': vi.fn(() =>
        Promise.resolve({ success: true, data: { asleep: 900, older: 100, newer: 200 } }),
      ),
    }),
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  });
  useProjects.setState({
    projects: [{ id: 'p' }, { id: 'q' }] as Project[],
    tasksByProject: { p: ['asleep', 'older', 'newer'].map((id) => task(id)), q: [task('x', 'q')] },
    activeProjectId: 'q',
    activeTaskId: 'x',
  });
  useUi.setState({ memoryRequestTaskId: null, memoryRequestProjectId: null });
});
afterEach(() => vi.unstubAllGlobals());

describe('showProjectMemory', () => {
  it('shows it in the awake task whose conversation changed last', async () => {
    states({ asleep: 'stopped', older: 'busy', newer: 'idle', x: 'busy' });
    await showProjectMemory('p');
    expect(shown()).toEqual({
      activeProjectId: 'p',
      activeTaskId: 'newer',
      memoryRequestTaskId: 'newer',
      memoryRequestProjectId: null,
    });
  });

  it('leaves out a task whose job failed, which showing would resume, but not one stopped by an API error', async () => {
    const failed = (type: ActivityError['type']): ActivityInfo => ({
      state: 'error',
      error: { type },
    });
    useRuntime.setState({ taskActivity: { newer: failed('supervisor') } });
    await showProjectMemory('p');
    expect(shown()).toMatchObject({ activeTaskId: null, memoryRequestProjectId: 'p' });

    useRuntime.setState({ taskActivity: { newer: failed('rate_limit') } });
    await showProjectMemory('p');
    expect(shown()).toMatchObject({ activeTaskId: 'newer' });
  });

  it('leaves out a task that fell asleep while it was picked', async () => {
    states({ older: 'busy', newer: 'idle' });
    const showing = showProjectMemory('p');
    states({ older: 'busy', newer: 'stopped' });
    await showing;
    expect(shown().activeTaskId).toBe('older');
  });

  it("opens the project's page, no task, while all of its tasks sleep", async () => {
    states({ asleep: 'stopped', x: 'busy' });
    await showProjectMemory('p');
    expect(shown()).toEqual({
      activeProjectId: 'p',
      activeTaskId: null,
      memoryRequestTaskId: null,
      memoryRequestProjectId: 'p',
    });
  });
});
