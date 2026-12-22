import { spawn, type ChildProcess } from 'child_process';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SupervisorSession } from '@shared/supervisor';

const sessions = vi.hoisted(() => ({ rows: [] as Array<Partial<SupervisorSession>> }));
vi.mock('electron', () => ({ app: {} }));
vi.mock('@main/utils/appWindow', () => ({}));
vi.mock('@main/utils/broadcast', () => ({ broadcast: vi.fn() }));
vi.mock('@main/utils/devMemoryLog', () => ({ devMemoryLog: {} }));
vi.mock('@main/services/telemetry', () => ({}));
vi.mock('@main/db', () => ({ databaseService: { getTask: () => ({ jobId: 'job1' }) } }));
vi.mock('@main/services/session', () => ({
  isJobRunning: () => true,
  supervisorService: { list: async () => sessions.rows },
}));

import { systemHealthService } from '../SystemHealthService';

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Rewrites its title when asked to end, and goes on. */
const STUBBORN = `$SIG{TERM} = sub { $0 = "renamed" }; $| = 1; print "$$\\n"; sleep 1 while 1;`;

let session: ChildProcess;
/** The shell a session's Bash call runs in, and what that runs. */
let shell: number;
let stubborn: number;

// Real processes under a shell that calls itself `claude`: there is no `ps` on Windows.
beforeEach(async (ctx) => {
  if (process.platform === 'win32') return ctx.skip();
  const bashCall = `echo $$; perl -e '${STUBBORN}' & wait`;
  session = spawn('/bin/sh', ['-c', '/bin/sh -c "$0" & read line', bashCall], {
    argv0: 'claude',
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  [shell, stubborn] = await new Promise<[number, number]>((resolve) => {
    let out = '';
    session.stdout!.on('data', (chunk) => {
      out += String(chunk);
      const pids = out.trim().split('\n').map(Number);
      if (pids.length === 2) resolve([pids[0]!, pids[1]!]);
    });
  });
  sessions.rows = [{ id: 'job1', pid: session.pid! }];
});

afterEach(() => {
  for (const pid of [stubborn, shell, session?.pid]) {
    if (pid && isAlive(pid)) process.kill(pid, 'SIGKILL');
  }
});

it('ends a real shell and its child that ignores SIGTERM and changes its title, not the session', async () => {
  await expect(systemHealthService.stopProcess('t1', shell)).resolves.toBe('stopped');
  expect([shell, stubborn].filter(isAlive)).toEqual([]);
  expect(isAlive(session.pid!)).toBe(true);
}, 15_000);

it('ends what a real session left once it is gone', async () => {
  const started = await systemHealthService.sessionProcesses('t1');
  expect(started.map((p) => p.pid)).toEqual([stubborn, shell]);
  const gone = new Promise((resolve) => session.once('exit', resolve));
  session.kill('SIGKILL');
  await gone;
  await systemHealthService.endSurvivors(started);
  expect([shell, stubborn].filter(isAlive)).toEqual([]);
}, 15_000);
