import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Project, Task } from '@shared/types';
import { runInit } from '@renderer/platform';
import { useProjects } from '@renderer/state/projects';
import { useUi } from '@renderer/state/ui';
import { projectViewModule, useProjectView } from '../projectView';

const TASK = { id: 't', projectId: 'p', archivedAt: null } as Task;
let stop: () => void;

beforeEach(() => {
  vi.stubGlobal('window', {
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  });
  useProjects.setState({
    projects: [{ id: 'p' }] as Project[],
    tasksByProject: { p: [TASK] },
    activeProjectId: 'p',
    activeTaskId: 't',
  });
  useProjectView.setState({ view: 'tasks' });
  useUi.setState({ memoryRequestProjectId: null });
  stop = runInit(projectViewModule.init);
});
afterEach(() => {
  stop();
  vi.unstubAllGlobals();
});

it('an ask for the memories waits for the project’s page, then is taken once', () => {
  useUi.getState().setMemoryRequestProjectId('p');
  expect(useProjectView.getState().view).toBe('tasks');
  useProjects.setState({ activeTaskId: null });
  expect(useProjectView.getState().view).toBe('memory');
  expect(useUi.getState().memoryRequestProjectId).toBeNull();
});

it('the page opens on its tasks again after a task was open', () => {
  useProjects.setState({ activeTaskId: null });
  useProjectView.setState({ view: 'prs' });
  useProjects.setState({ activeTaskId: 't' });
  useProjects.setState({ activeTaskId: null });
  expect(useProjectView.getState().view).toBe('tasks');
});
