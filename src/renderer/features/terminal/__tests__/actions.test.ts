import { describe, expect, it, vi } from 'vitest';
import type { Project, Task } from '@shared/types';
import { WIZARDS } from '@shared/wizards';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { useProjects } from '@renderer/state/projects';
import { launchWizard, readWizardsDone } from '../actions';

const answering = (response: { success: boolean; data?: boolean; error?: string }) =>
  vi.stubGlobal('window', {
    electronAPI: makeElectronApiMock({ wizardCompleted: vi.fn(() => Promise.resolve(response)) }),
  });
const every = (done: boolean) => Object.fromEntries(WIZARDS.map((w) => [w.id, done]));

describe('readWizardsDone', () => {
  it("reads each wizard's artifact", async () => {
    answering({ success: true, data: true });
    expect(await readWizardsDone('/code/app')).toEqual(every(true));
  });

  it('counts a wizard whose read fails as not done', async () => {
    answering({ success: false, error: 'unreadable' });
    expect(await readWizardsDone('/code/app')).toEqual(every(false));
  });
});

describe('launchWizard', () => {
  const project = { id: 'p1', name: 'perf' } as Project;
  const task = { id: 't1', name: 'fix', projectId: 'p1' } as Task;

  function withBridge() {
    const requestWizard = vi.fn(() => Promise.resolve({ success: true }));
    vi.stubGlobal('window', { electronAPI: makeElectronApiMock({ requestWizard }) });
    return requestWizard;
  }

  it('runs the wizard on the task, forced, named by the task and its project', () => {
    const requestWizard = withBridge();
    useProjects.setState({ projects: [project], tasksByProject: { p1: [task] } });
    launchWizard('t1', 'ports', '/code/app');
    expect(requestWizard).toHaveBeenCalledWith({
      featureId: 'ports',
      taskId: 't1',
      projectId: 'p1',
      taskName: 'fix',
      projectName: 'perf',
      cwd: '/code/app',
      force: true,
    });
  });

  it('does nothing for a task or project it cannot find', () => {
    const requestWizard = withBridge();
    useProjects.setState({ projects: [], tasksByProject: { p1: [task] } });
    launchWizard('t1', 'ports', '/code/app');
    useProjects.setState({ projects: [project], tasksByProject: {} });
    launchWizard('t1', 'ports', '/code/app');
    expect(requestWizard).not.toHaveBeenCalled();
  });
});
