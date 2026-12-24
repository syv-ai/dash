import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { brokenOnWindows, windowsLacks } from '@shared/__tests__/helpers/platform';
import { ptyRegistry } from '../PtyRegistry';
import { startCommandPty, startPty } from '../shellPty';
import { nodeScript } from './helpers/nodeScript';

// No windows under test (utils/__mocks__/broadcast.ts).
vi.mock('@main/utils/broadcast');
// No database, so no task's ports.
vi.mock('@main/services/ports', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@main/services/ports')>()),
  getWorktreePortEnv: () => ({}),
}));

// Electron's `app` (for the shell's rc folder and history file) is not there under vitest.
vi.mock('../ptyShellConfig', () => ({
  ensureShellConfig: () => os.tmpdir(),
  shellHistoryPath: () => path.join(os.tmpdir(), 'dash-test-history'),
}));

// Real node-pty under Electron's Node ABI (same as production). Graceful kill
// signals the child by its kind and waits for it to exit before resolving,
// escalating to SIGKILL only past the grace window.

const IDS: string[] = [];

/** Waits until the PTY has printed `text` (a real shell's start-up time varies with load). */
async function printed(id: string, text: string): Promise<void> {
  await vi.waitFor(
    async () => {
      expect(await ptyRegistry.readText(id, 24)).toContain(text);
    },
    { timeout: 5_000, interval: 25 },
  );
}

async function spawnSleep(id: string, run = nodeScript('setTimeout(() => {}, 30_000)')) {
  IDS.push(id);
  await startCommandPty({
    kind: 'service',
    id,
    ...run,
    cwd: os.tmpdir(),
    cols: 80,
    rows: 24,
    env: {},
    owner: null,
    taskId: 't1',
    featureId: 'ports',
  });
  await new Promise((r) => setTimeout(r, 200)); // let it start
}

afterEach(() => {
  for (const id of IDS.splice(0)) void ptyRegistry.kill(id);
  void ptyRegistry.killAll();
});

describe('killPtyAwait (graceful kill)', () => {
  it('resolves only after the process is gone, and removes it from the registry', async () => {
    await spawnSleep('service:t1:graceful');
    expect(ptyRegistry.has('service:t1:graceful')).toBe(true);

    await ptyRegistry.kill('service:t1:graceful');

    expect(ptyRegistry.has('service:t1:graceful')).toBe(false);
  });

  it.skipIf(brokenOnWindows('a killed PTY says no exit, so every kill waits out the grace'))(
    'exits a child that goes when asked well within the grace window',
    async () => {
      await spawnSleep('service:t1:fast');
      const start = Date.now();
      await ptyRegistry.kill('service:t1:fast');
      // It dies at once: the kill must not wait out the 3 s grace.
      expect(Date.now() - start).toBeLessThan(1500);
    },
  );

  it('resolves immediately when the id is unknown', async () => {
    await expect(ptyRegistry.kill('service:t1:nope')).resolves.toBeUndefined();
  });

  it('killAll awaits every child and empties the registry', async () => {
    await spawnSleep('service:t1:a');
    await spawnSleep('service:t1:b');
    await ptyRegistry.killAll();
    expect(ptyRegistry.has('service:t1:a')).toBe(false);
    expect(ptyRegistry.has('service:t1:b')).toBe(false);
  });

  it.skipIf(windowsLacks('signals'))(
    'ends an interactive shell tab well inside the grace window',
    async () => {
      // An interactive shell ignores SIGTERM, so a SIGTERM'd one sat out the window.
      const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-shell-'));
      // sh, not bash: Debian's and Ubuntu's bash reads /etc/bash.bashrc, which sets its own PS1.
      vi.stubEnv('SHELL', '/bin/sh');
      vi.stubEnv('HOME', home); // no rc file of the user's
      vi.stubEnv('PS1', 'ready$ ');
      try {
        IDS.push('shell:t1');
        await startPty({ id: 'shell:t1', cwd: home, cols: 80, rows: 24 });
        await printed('shell:t1', 'ready$');
        const start = Date.now();
        await ptyRegistry.kill('shell:t1');
        expect(Date.now() - start).toBeLessThan(1_000);
      } finally {
        vi.unstubAllEnvs();
        vi.restoreAllMocks();
        fs.rmSync(home, { recursive: true, force: true });
      }
    },
    10_000,
  );

  it.skipIf(windowsLacks('signals'))(
    "runs a service's SIGTERM handler, as a dev server's shutdown needs",
    async () => {
      const ran = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dash-service-')), 'ran');
      await spawnSleep('service:t1:trap', {
        command: '/bin/sh',
        args: ['-c', `trap 'echo > ${ran}; exit 0' TERM; echo READY; while :; do sleep 0.05; done`],
      });
      await printed('service:t1:trap', 'READY');
      await ptyRegistry.kill('service:t1:trap');
      expect(fs.existsSync(ran)).toBe(true);
      fs.rmSync(path.dirname(ran), { recursive: true, force: true });
    },
    10_000,
  );
});
