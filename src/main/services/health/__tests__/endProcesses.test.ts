import { execFileSync, spawn, type ChildProcess } from 'child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SupervisorSession } from '@shared/supervisor';

const sessions = vi.hoisted(() => ({ rows: [] as Array<Partial<SupervisorSession>> }));
vi.mock('electron', () => ({ app: { getPath: () => '/data/Dash' } }));
vi.mock('@main/utils/appWindow', () => ({}));
vi.mock('@main/utils/broadcast', () => ({ broadcast: vi.fn() }));
vi.mock('@main/utils/devMemoryLog', () => ({ devMemoryLog: {} }));
vi.mock('@main/services/telemetry', () => ({ telemetryService: { capture: vi.fn() } }));
vi.mock('@main/db', () => ({
  databaseService: { getTask: () => ({ id: 't1', jobId: 'job1' }), getProject: () => undefined },
}));
vi.mock('@main/services/session', () => ({
  isJobRunning: () => true,
  supervisorService: { listAll: async () => sessions.rows, mayRun: () => true },
}));

import { taskTag } from '@main/utils/taskTag';
import { processHost } from '../host';
import { systemHealthService } from '../SystemHealthService';

/** Those of `pids` that run. A zombie doesn't: the session's stand-in never asks how its
 *  children ended, so on Linux they stay as that. */
const alive = (pids: readonly number[]): number[] =>
  pids.filter((pid) => {
    try {
      const stat = execFileSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' });
      return !stat.trim().startsWith('Z');
    } catch {
      return false;
    }
  });

/** Rewrites its title when asked to end, and goes on. */
const STUBBORN = `alarm 60; $SIG{TERM} = sub { $0 = "renamed" }; $| = 1; print "stubborn $$\\n"; sleep 1 while 1;`;
/** Starts another when asked to end, and ends, which leaves that one to pid 1; given a word it
 *  goes on too. */
const FORKS = `alarm 60; $| = 1;
$SIG{TERM} = sub {
  return if $forked++;
  if (!fork) { alarm 60; $SIG{TERM} = "DEFAULT"; print "late $$\\n"; sleep 1 while 1 }
  exit unless @ARGV;
};
print "forks $$\\n"; sleep 1 while 1;`;
/** Stand-ins for Claude Code's processes: shell scripts of its subcommands' names, run by a
 *  shell that calls itself `claude`, so `ps` shows `claude bg-spare`. */
const SCRIPTS = {
  'bg-pty-host': `exec 3<&0
perl -e 'exec {"/bin/sh"} "claude", "bg-spare"' <&3 &
wait`,
  'bg-spare': `echo session $$
/bin/sh call &
read line`,
  // The shell a session's Bash call runs in, and what that runs.
  call: `echo shell $$
perl stubborn.pl &
perl apart.pl &
[ ! -f forks ] || perl forks.pl $(cat forks) &
wait`,
  'stubborn.pl': STUBBORN,
  'forks.pl': FORKS,
  // Starts a kernel session of its own, as `setsid`, tmux and Claude Code's supervisor do.
  'apart.pl': `use POSIX; alarm 60; POSIX::setsid(); $| = 1; print "apart $$\\n"; sleep 1 while 1;`,
};

let dir: string;
let host: ChildProcess;
/** The pids of what each script started, by its name. */
let started: Map<string, number>;
const pidOf = (name: string) => started.get(name)!;

// Real processes, by scripts for `sh` and Perl: Windows has its own (endProcesses.win32.test.ts).
beforeEach((ctx) => {
  started = new Map();
  if (process.platform === 'win32') return ctx.skip();
  dir = mkdtempSync(path.join(tmpdir(), 'dash-end-processes-'));
  for (const [name, script] of Object.entries(SCRIPTS)) writeFileSync(path.join(dir, name), script);
});

/** Runs the scripts until each has said its pid; `forks` is `forks.pl`'s word, null for none. */
async function begin(forks: string | null = null): Promise<void> {
  if (forks !== null) writeFileSync(path.join(dir, 'forks'), forks);
  host = spawn('/bin/sh', ['bg-pty-host'], {
    argv0: 'claude',
    cwd: dir,
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  started.set('host', host.pid!);
  await new Promise<void>((resolve) => {
    let out = '';
    host.stdout!.on('data', (chunk) => {
      out += String(chunk);
      for (const [, name, pid] of out.matchAll(/^(\w+) (\d+)\n/gm)) started.set(name!, Number(pid));
      if (started.size === (forks === null ? 5 : 6)) resolve();
    });
  });
  sessions.rows = [{ home: 'default', id: 'job1', kind: 'background', pid: pidOf('session') }];
}

afterEach(() => {
  if (process.platform === 'win32') return;
  for (const pid of alive([...started.values()])) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // It ended since.
    }
  }
  rmSync(dir, { recursive: true, force: true });
});

async function stopShell() {
  const shell = (await processHost().list())!.find((r) => r.pid === pidOf('shell'))!;
  return systemHealthService.stopProcess({ taskId: 't1', ...shell, detached: false });
}

it('ends a real shell and its child that ignores SIGTERM and changes its title, neither the session nor what was started detached', async () => {
  await begin();
  await expect(stopShell()).resolves.toEqual({
    kind: 'stopped',
    apart: [{ pid: pidOf('apart'), command: expect.stringContaining('apart.pl') }],
  });
  expect(alive([pidOf('shell'), pidOf('stubborn')])).toEqual([]);
  expect(alive([pidOf('session'), pidOf('host'), pidOf('apart')])).toHaveLength(3);
}, 15_000);

it('ends also what a real process that goes on started when asked to end', async () => {
  await begin('stays');
  await expect(stopShell()).resolves.toMatchObject({ kind: 'stopped' });
  expect(started.has('late')).toBe(true);
  expect(alive([pidOf('shell'), pidOf('forks'), pidOf('late')])).toEqual([]);
}, 15_000);

it('does not claim to have ended what a real process started as it ended', async () => {
  await begin('');
  const said = await stopShell().catch((err: Error) => err.message);
  expect(said).toContain(`(pid ${pidOf('late')})`);
  expect(said).toContain(`Dash could not end pid ${pidOf('late')}.`);
  expect(alive([pidOf('late')])).toHaveLength(1);
}, 15_000);

it('ends what a real session left once it is gone, and names what was started detached', async () => {
  await begin();
  const left = (await systemHealthService.sessionProcesses('t1'))!;
  expect(left.apart.map((p) => p.pid)).toEqual([pidOf('apart')]);
  expect(new Set(left.processes.map((p) => p.pid))).toEqual(
    new Set([pidOf('shell'), pidOf('stubborn')]),
  );
  process.kill(pidOf('session'), 'SIGKILL');
  await vi.waitFor(() => expect(alive([pidOf('session')])).toEqual([]));
  sessions.rows = [];
  await expect(systemHealthService.endSurvivors(left)).resolves.toEqual({
    reason: expect.stringContaining('It runs in its own session'),
    processes: [{ pid: pidOf('apart'), command: expect.stringContaining('apart.pl') }],
  });
  expect(alive([pidOf('shell'), pidOf('stubborn')])).toEqual([]);
  expect(alive([pidOf('apart')])).toHaveLength(1);
}, 15_000);

it('ends a real process that runs on its own in a kernel session of its own, with what is under it, for the task its tag names alone', async () => {
  sessions.rows = [];
  // Electron as Node: macOS shows no environment of its own programs, such as Perl.
  const server = `const { spawn } = require('child_process');
    if (process.argv[1] === 'start') {
      const child = spawn(process.execPath, ['-e', process.env.SERVER], { detached: true, stdio: ['ignore', 1, 1] });
      console.log('server ' + child.pid);
      child.unref();
    } else {
      console.log('under ' + spawn('/bin/sleep', ['60']).pid);
      setTimeout(() => {}, 60000);
    }`;
  const launcher = spawn(process.execPath, ['-e', server, 'start'], {
    env: {
      ELECTRON_RUN_AS_NODE: '1',
      PATH: process.env.PATH,
      SERVER: server,
      DASH_TASK: taskTag('/data/Dash', 't1'),
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let out = '';
  launcher.stdout.on('data', (chunk) => {
    out += String(chunk);
    for (const [, name, pid] of out.matchAll(/^(\w+) (\d+)\n/gm)) started.set(name!, Number(pid));
  });
  await vi.waitFor(() => expect([started.size, launcher.exitCode]).toEqual([2, 0]), 10_000);

  const { startedAt } = (await processHost().list())!.find((r) => r.pid === pidOf('server'))!;
  const stop = (taskId: string) =>
    systemHealthService.stopProcess({ taskId, pid: pidOf('server'), startedAt, detached: true });
  await expect(stop('t2')).rejects.toThrow('can no longer tell');
  expect(alive([pidOf('server'), pidOf('under')])).toHaveLength(2);
  await expect(stop('t1')).resolves.toEqual({ kind: 'stopped', apart: [] });
  expect(alive([pidOf('server'), pidOf('under')])).toEqual([]);
}, 15_000);
