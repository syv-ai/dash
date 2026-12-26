import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as os from 'os';
import * as path from 'path';
import { pinPlatform } from '@shared/__tests__/helpers/platform';
import { removeDir } from '@shared/__tests__/helpers/removeDir';

/* What following Claude Code's sessions costs with one config folder: the CLI calls and the watches. */

const cli = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock('@main/utils/cliExec', () => ({
  execCli: async (_file: string, args: string[]) => {
    cli.calls.push(args.join(' '));
    return { stdout: '[]', stderr: '' };
  },
}));
vi.mock('fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs')>();
  return { ...actual, watch: vi.fn(actual.watch) };
});
vi.mock('electron', () => ({
  app: { on: vi.fn(), removeListener: vi.fn() },
  powerMonitor: { on: vi.fn(), removeListener: vi.fn() },
}));
vi.mock('@main/utils/broadcast', () => ({ broadcast: vi.fn() }));
vi.mock('@main/services/claude/claudeCli', () => ({
  findClaudePath: async () => '/usr/local/bin/claude',
}));
vi.mock('@main/db/DatabaseService', () => ({
  databaseService: {
    getTasksWithSessions: () => [],
    getTask: () => undefined,
    getRemoteControlChoices: () => new Map(),
  },
}));

import * as fs from 'fs';
import { POLL_FOCUSED_MS, supervisorService } from '../SupervisorService';

// Windows runs `claude` through cmd.exe, which no test here is about.
pinPlatform('linux');

let configDir: string;
beforeEach(() => {
  configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-polling-'));
  for (const job of ['j1', 'j2']) {
    fs.mkdirSync(path.join(configDir, 'jobs', job), { recursive: true });
  }
  vi.stubEnv('CLAUDE_CONFIG_DIR', configDir);
  vi.useFakeTimers();
});
afterEach(async () => {
  supervisorService.stopPolling();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await removeDir(configDir);
});

it('is one listing per interval and one watch per job folder, with no task and no session too', async () => {
  supervisorService.startPolling();
  await vi.advanceTimersByTimeAsync(0);
  expect(cli.calls).toEqual(['agents --json --all']);
  await vi.advanceTimersByTimeAsync(4 * POLL_FOCUSED_MS);
  expect(cli.calls).toEqual(Array(5).fill('agents --json --all'));
  expect(vi.mocked(fs.watch).mock.calls.map(([dir]) => dir)).toEqual(
    ['jobs', 'jobs/j1', 'jobs/j2'].map((dir) => path.join(configDir, dir)),
  );
});
