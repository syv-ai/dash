import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
import type { RestartFailure } from '@main/services/session';

/* A batch of restarts onto an update, every one of which fails. */

const m = vi.hoisted(() => ({ root: '' }));
vi.mock('electron', () => ({ app: { on: vi.fn(), removeListener: vi.fn() } }));
vi.mock('@main/utils/broadcast');
vi.mock('@main/services/telemetry', () => ({ telemetryService: { capture: vi.fn() } }));
vi.mock('@main/claudeContract/driftReporter', () => ({ reportFindings: vi.fn() }));
vi.mock('@main/db', () => ({
  databaseService: {
    getTasksWithSessions: () => ['t1', 't2'].map((id) => ({ id, jobId: `job-${id}` })),
  },
}));
vi.mock('@main/services/claude', () => ({
  findClaudePath: async () => path.join(m.root, 'claude'),
  detectClaudeCli: async () => ({ version: '2.1.333' }),
  jobOf: (task: { jobId: string }) => ({
    home: { jobsDir: () => path.join(m.root, 'jobs') },
    id: task.jobId,
  }),
  jobKeyOf: (task: { jobId: string }) => task.jobId,
}));
vi.mock('@main/services/session', async () => ({
  ...(await vi.importActual('@main/services/session/restartToast')),
  activityEvents: { on: vi.fn(), removeListener: vi.fn() },
  activityMonitor: { getAll: () => ({}) },
  supervisorService: {
    on: vi.fn(),
    removeListener: vi.fn(),
    // No such process: the version comes from the job's state.json.
    getSessions: () => ['t1', 't2'].map((id) => ({ home: null, id: `job-${id}`, pid: 2 ** 30 })),
  },
  taskSessionService: {
    restartAndStart: async (taskId: string, opts: { tell: (failure: RestartFailure) => void }) => {
      opts.tell({ taskId, name: taskId, reason: 'No space left on device' });
      throw new Error('No space left on device');
    },
  },
}));

import { broadcast } from '@main/utils/broadcast';
import { claudeUpdateService } from '../ClaudeUpdateService';

beforeEach(() => {
  m.root = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-claude-update-'));
  fs.writeFileSync(path.join(m.root, 'claude'), '');
  for (const id of ['t1', 't2']) {
    const job = path.join(m.root, 'jobs', `job-${id}`);
    fs.mkdirSync(job, { recursive: true });
    fs.writeFileSync(path.join(job, 'state.json'), '{"cliVersion":"2.1.332"}');
  }
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(async () => {
  claudeUpdateService.stop();
  vi.restoreAllMocks();
  await removeDir(m.root);
});

it('tells of the restarts an update could not make in one toast', async () => {
  claudeUpdateService.start();
  await vi.waitFor(() => expect(claudeUpdateService.getState().outdated).toHaveLength(2), 5_000);
  claudeUpdateService.restart('now');
  const toasts = () =>
    vi.mocked(broadcast).mock.calls.filter(([channel]) => channel === 'app:toast');
  await vi.waitFor(() => expect(toasts()).toHaveLength(1));
  expect(claudeUpdateService.getState().restart).toEqual({ phase: 'none' });
  expect(toasts()).toEqual([
    ['app:toast', expect.objectContaining({ title: "2 tasks didn't restart" })],
  ]);
});
