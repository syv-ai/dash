import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { createServer } from 'net';
import { tmpdir } from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pinPlatform } from '@shared/__tests__/helpers/platform';
import { parseLsof, parseSs, readListeningPorts } from '../listeningPorts';

describe('the ports a process listens on', () => {
  it('are read of lsof, each once', () => {
    const out = 'p12\nf20\nn*:3000\nf21\nn[::1]:3000\nf22\nn127.0.0.1:8080\np13\nf4\nn*:*\n';
    expect([...parseLsof(out)]).toEqual([[12, [3000, 8080]]]);
  });

  it('are read of ss, for every process that holds the socket', () => {
    const out = [
      'LISTEN 0 511 127.0.0.1:3000 0.0.0.0:* users:(("node",pid=12,fd=20),("node",pid=13,fd=3))',
      'LISTEN 0 511 [::1]:3000 [::]:* users:(("node",pid=12,fd=21))',
      'LISTEN 0 128 0.0.0.0:22 0.0.0.0:*',
    ].join('\n');
    expect([...parseSs(out)]).toEqual([
      [12, [3000]],
      [13, [3000]],
    ]);
  });

  it.runIf(process.platform === 'darwin')(
    'are read of a real one, beside one that listens on nothing and one that has ended',
    async () => {
      const server = createServer().listen(0, '127.0.0.1');
      try {
        await new Promise((resolve) => server.once('listening', resolve));
        const { port } = server.address() as { port: number };
        const got = await readListeningPorts(new Set([process.pid, process.ppid, 999_999]));
        expect(got.get(process.pid)).toContain(port);
      } finally {
        server.close();
      }
    },
  );
});

describe.skipIf(process.platform === 'win32')('an ss that exits with 1', () => {
  pinPlatform('linux');
  const dir = mkdtempSync(path.join(tmpdir(), 'dash-ports-'));
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  it('is told of as a failed read, not taken for "no ports"', async () => {
    writeFileSync(path.join(dir, 'ss'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    vi.stubEnv('PATH', dir);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect((await readListeningPorts(new Set([1]))).size).toBe(0);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('[systemHealth.ports]'),
      expect.any(Error),
    );
  });
});
