import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project, Task } from '@shared/types';
import {
  installWindow,
  makeElectronApiMock,
  mockSnapshots,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import '../sessions';

/* The supervisor's sessions, and adopting one as a task. */

vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn(), failure: vi.fn() },
}));

let api: ReturnType<typeof makeElectronApiMock>;

async function fresh() {
  vi.resetModules();
  const platform = await import('@renderer/platform');
  const { sessionsModule, useSessions } = await import('../sessions');
  const { useProjects } = await import('@renderer/state/projects');
  return { ...platform, sessionsModule, useSessions, useProjects };
}

beforeEach(() => {
  api = makeElectronApiMock();
  installWindow(api);
});
afterEach(() => resetWindow());

describe('sessions', () => {
  it('seeds from the session:list snapshot and follows pushed listings', async () => {
    const row = { home: 'default', id: 'abcd1234', cwd: '/p/a', kind: 'background', startedAt: 1 };
    api['events:snapshot'] = mockSnapshots({ 'session:list': [row] });
    const { bus, runInit, sessionsModule, useSessions } = await fresh();
    const stop = runInit(sessionsModule.init);
    await vi.waitFor(() => expect(useSessions.getState().sessions).toEqual([row]));
    bus.emit('session:list', []);
    expect(useSessions.getState().sessions).toEqual([]);
    stop();
    expect(bus.counts()['session:list']).toBeUndefined();
  });

  it('adopt reloads the project tasks and returns the task', async () => {
    const adopted = { id: 't9', projectId: 'a', jobId: 'abcd1234', archivedAt: null } as Task;
    api['session:adopt'] = vi.fn(() => Promise.resolve({ success: true, data: adopted }));
    api['task:list'] = vi.fn(() => Promise.resolve({ success: true, data: [adopted] }));
    const { useSessions, useProjects } = await fresh();
    useProjects.setState({ projects: [{ id: 'a' } as Project] });
    const result = await useSessions.getState().adopt('a', { home: 'default', jobId: 'abcd1234' });
    expect(result).toEqual(adopted);
    expect(api['session:adopt']).toHaveBeenCalledWith({
      projectId: 'a',
      home: 'default',
      jobId: 'abcd1234',
    });
    expect(useProjects.getState().tasksByProject.a).toEqual([adopted]);
  });
});
