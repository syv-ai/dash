import { beforeEach, expect, it, vi } from 'vitest';
import type { SystemReport } from '@shared/systemHealth';

const list = vi.hoisted(() => vi.fn());
vi.mock('../host', async () => ({
  ...(await vi.importActual<object>('../host/types')),
  processHost: () => ({ list }),
}));
vi.mock('electron', () => ({
  app: {
    getPath: () => '/data/Dash',
    getAppMetrics: () => [{ pid: 7, type: 'Browser', memory: { workingSetSize: 1024 } }],
  },
}));
vi.mock('@main/utils/appWindow', () => ({}));
vi.mock('@main/utils/broadcast', () => ({ broadcast: vi.fn() }));
vi.mock('@main/utils/devMemoryLog', () => ({ devMemoryLog: {} }));
vi.mock('@main/services/telemetry', () => ({ telemetryService: { capture: vi.fn() } }));
vi.mock('@main/db', () => ({
  databaseService: {
    getTask: () => ({ id: 't1', jobId: 'job1' }),
    getTasksWithSessions: () => [],
    getProject: () => undefined,
  },
}));
const session = { home: 'default', id: 'job1', kind: 'background', pid: 200 };
vi.mock('@main/services/session', () => ({
  isJobRunning: () => true,
  supervisorService: {
    listAll: async () => [session],
    getSessions: () => [session],
    hasListed: () => true,
    unlistedHomes: () => 0,
    mayRun: () => true,
  },
}));

import { UnfinishedProcessList } from '../host/types';
import { systemHealthService } from '../SystemHealthService';

// A Windows that refuses Dash its PowerShell.
beforeEach(() => {
  list.mockReset().mockResolvedValue(null);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

it('still reports Dash’s own memory', async () => {
  const report: SystemReport = await systemHealthService.read();
  expect(report).toMatchObject({ metric: 'working_set', dashBytes: 1024 * 1024, tasks: [] });
});

it('tells an archive of nothing left, and keeps what an earlier listing told', async () => {
  await expect(systemHealthService.sessionProcesses('t1')).resolves.toBeNull();
  const before = { sessionPid: 200, processes: [], apart: [], detached: [], rows: [] };
  await expect(systemHealthService.sessionProcesses('t1', before)).resolves.toBe(before);
});

it('ends nothing, and says why', async () => {
  await expect(
    systemHealthService.stopProcess({ taskId: 't1', pid: 9, startedAt: 0, detached: false }),
  ).rejects.toThrow('Dash could not list the processes');
  expect(list).toHaveBeenCalledOnce();
});

it('tells an archive that a list too slow to come was not read, after one try', async () => {
  list.mockRejectedValue(new UnfinishedProcessList('slow'));
  await expect(systemHealthService.sessionProcesses('t1')).rejects.toThrow('Dash could not list');
  expect(list).toHaveBeenCalledOnce();
});
