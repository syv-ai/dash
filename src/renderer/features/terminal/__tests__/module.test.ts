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
    disposeByPrefix: vi.fn(),
    // As the registry does it, so the tests see which ids go.
    disposeTaskShells: vi.fn((taskId: string) => {
      void sessionRegistry.dispose(`shell:${taskId}`);
      void sessionRegistry.disposeByPrefix(`shell:${taskId}:`);
    }),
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
    return {
      dispose: vi.mocked(sessionRegistry.dispose).mock.calls.map((c) => c[0]),
      disposeByPrefix: vi.mocked(sessionRegistry.disposeByPrefix).mock.calls.map((c) => c[0]),
    };
  }

  it("disposes a deleted task's agent, shells and service tabs", async () => {
    const { useProjects } = await import('@renderer/state/projects');
    useProjects.setState({ tasksByProject: { p1: [task('t1')] } });
    await useProjects.getState().deleteTask(task('t1'));
    expect(await disposed()).toEqual({
      dispose: ['t1', 'shell:t1'],
      disposeByPrefix: ['shell:t1:', 'service:t1:'],
    });
  });

  it("disposes a sleeping task's agent and shells, not its service tabs", async () => {
    const { useProjects } = await import('@renderer/state/projects');
    await useProjects.getState().closeTask('t1');
    expect(await disposed()).toEqual({
      dispose: ['t1', 'shell:t1'],
      disposeByPrefix: ['shell:t1:'],
    });
  });

  it('stops listening once torn down', async () => {
    const { useProjects } = await import('@renderer/state/projects');
    stop();
    await useProjects.getState().closeTask('t1');
    expect(await disposed()).toEqual({ dispose: [], disposeByPrefix: [] });
  });
});
