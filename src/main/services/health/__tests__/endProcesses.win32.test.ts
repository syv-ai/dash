import { execFileSync, spawn, type ChildProcess } from 'child_process';
import { copyFileSync, mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
import type { SupervisorSession } from '@shared/supervisor';

const sessions = vi.hoisted(() => ({ rows: [] as Array<Partial<SupervisorSession>> }));
vi.mock('electron', () => ({ app: { getPath: () => 'C:\\data\\Dash' } }));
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

import { processHost } from '../host';
import { systemHealthService } from '../SystemHealthService';

/** Stand-ins for Claude Code's processes: Node named `claude.exe`, running a script of its
 *  subcommand's name. The session's name says nothing, as on Windows. Each says its pid. */
const SCRIPTS = {
  daemon: `for (const of of ['a', 'b']) start(process.execPath, ['bg-pty-host', of]);`,
  'bg-pty-host': `start(process.execPath, ['session', of]);`,
  session: `const shell = start('cmd.exe', ['/d', '/c', 'ping -n 60 127.0.0.1 >nul & rem']);
    console.log('shell-' + of, shell.pid);`,
};
const PRELUDE = `const of = process.argv[2] ?? '';
const start = (file, args) =>
  require('child_process').spawn(file, args, { stdio: 'inherit', windowsHide: true });
console.log(require('path').basename(__filename) + '-' + of, process.pid);
setTimeout(() => {}, 60000);
`;

const runs = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

describe.runIf(process.platform === 'win32')(
  'ending real processes on Windows',
  { timeout: 60_000 },
  () => {
    let dir: string;
    let daemon: ChildProcess;
    let started: Map<string, number>;
    const pidOf = (name: string) => started.get(name)!;
    const CLAUDES = ['daemon-', 'bg-pty-host-a', 'bg-pty-host-b', 'session-b'];

    beforeEach(async () => {
      dir = mkdtempSync(path.join(tmpdir(), 'dash end-'));
      const claude = path.join(dir, 'claude.exe');
      const node = execFileSync('where.exe', ['node.exe'], { encoding: 'utf8' }).split(/\r?\n/)[0]!;
      copyFileSync(node, claude);
      for (const [name, script] of Object.entries(SCRIPTS)) {
        writeFileSync(path.join(dir, name), PRELUDE + script);
      }
      started = new Map();
      daemon = spawn(claude, ['daemon'], { cwd: dir, stdio: ['ignore', 'pipe', 'inherit'] });
      let out = '';
      daemon.stdout!.on('data', (chunk) => {
        out += String(chunk);
        for (const [, name, pid] of out.matchAll(/^(\S+) (\d+)\r?\n/gm)) {
          started.set(name!, Number(pid));
        }
      });
      await vi.waitFor(() => expect(started.size).toBe(7), 20_000);
      // What each shell runs, by the listing.
      await vi.waitFor(
        async () => {
          const rows = (await processHost().list())!;
          for (const of of ['a', 'b']) {
            const ping = rows.find(
              (r) => r.ppid === pidOf(`shell-${of}`) && /ping/i.test(r.command),
            );
            expect(ping).toBeDefined();
            started.set(`ping-${of}`, ping!.pid);
          }
        },
        { timeout: 20_000, interval: 250 },
      );
      // B's isn't listed, as another Dash's or account's may not be.
      sessions.rows = [
        { home: 'default', id: 'job1', kind: 'background', pid: pidOf('session-a') },
      ];
    });

    afterEach(async () => {
      for (const pid of [...started.values()].filter(runs)) process.kill(pid);
      await removeDir(dir);
    });

    const expectAllBut = (...ended: string[]) =>
      expect([...started].filter(([, pid]) => !runs(pid)).map(([name]) => name)).toEqual(
        expect.arrayContaining(ended),
      );

    it('ends a shell of the session and what it runs, and none of Claude Code’s', async () => {
      const shell = (await processHost().list())!.find((r) => r.pid === pidOf('shell-a'))!;
      await expect(
        systemHealthService.stopProcess({ taskId: 't1', ...shell, detached: false }),
      ).resolves.toEqual({ kind: 'stopped', apart: [] });
      expectAllBut('shell-a', 'ping-a');
      for (const name of [...CLAUDES, 'session-a', 'shell-b', 'ping-b']) {
        expect(runs(pidOf(name)), name).toBe(true);
      }
    });

    it('ends what a session left once it is gone, and nothing of the next one', async () => {
      const left = (await systemHealthService.sessionProcesses('t1'))!;
      process.kill(pidOf('session-a'));
      await vi.waitFor(() => expect(runs(pidOf('session-a'))).toBe(false));
      expect(runs(pidOf('ping-a'))).toBe(true);
      sessions.rows = [];
      await expect(systemHealthService.endSurvivors(left)).resolves.toBeNull();
      expectAllBut('session-a', 'shell-a', 'ping-a');
      for (const name of [...CLAUDES, 'shell-b', 'ping-b']) {
        expect(runs(pidOf(name)), name).toBe(true);
      }
    });
  },
);
