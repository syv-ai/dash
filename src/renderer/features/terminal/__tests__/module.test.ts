import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import { runInit } from '@renderer/platform';
import type { Task } from '@shared/types';

vi.mock('../engine/SessionRegistry', () => {
  const sessionRegistry = {
    setKeptReady: vi.fn(),
    dispose: vi.fn(),
    disposeTaskShells: vi.fn(),
    disposeTaskServices: vi.fn(),
    restartAllForTask: vi.fn(),
  };
  return { sessionRegistry };
});

const task = (id: string): Task =>
  ({ id, projectId: 'p1', name: id, branch: 'b', path: `/p/p1/${id}`, archivedAt: null }) as Task;

describe('terminalModule', () => {
  let stop: () => void;
  beforeEach(async () => {
    installWindow(makeElectronApiMock());
    const { terminalModule } = await import('../module');
    stop = runInit((scope) => terminalModule.init(scope));
  });
  afterEach(() => {
    stop();
    resetWindow();
    vi.clearAllMocks();
  });

  async function disposed() {
    const { sessionRegistry } = await import('../engine/SessionRegistry');
    const tasks = (fn: (taskId: string) => void) => vi.mocked(fn).mock.calls.map((c) => c[0]);
    return {
      agents: tasks(sessionRegistry.dispose),
      shells: tasks(sessionRegistry.disposeTaskShells),
      services: tasks(sessionRegistry.disposeTaskServices),
    };
  }

  it("disposes a deleted task's agent, shells and service tabs", async () => {
    const { useProjects } = await import('@renderer/state/projects');
    useProjects.setState({ tasksByProject: { p1: [task('t1')] } });
    await useProjects.getState().deleteTask(task('t1'));
    expect(await disposed()).toEqual({ agents: ['t1'], shells: ['t1'], services: ['t1'] });
  });

  it("disposes a sleeping task's agent and shells, not its service tabs", async () => {
    const { useProjects } = await import('@renderer/state/projects');
    await useProjects.getState().closeTask('t1');
    expect(await disposed()).toEqual({ agents: ['t1'], shells: ['t1'], services: [] });
  });

  it("restarts a task's terminals when the ports wizard asks", async () => {
    const { bus } = await import('@renderer/platform');
    const { sessionRegistry } = await import('../engine/SessionRegistry');
    bus.emit('ports:restartRequested', { taskId: 't1' });
    expect(sessionRegistry.restartAllForTask).toHaveBeenCalledWith('t1');
  });

  it('stops listening once torn down', async () => {
    const { useProjects } = await import('@renderer/state/projects');
    stop();
    await useProjects.getState().closeTask('t1');
    expect(await disposed()).toEqual({ agents: [], shells: [], services: [] });
  });
});
