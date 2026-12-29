import { spawn, type ChildProcess } from 'child_process';
import { createServer } from 'net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { win32 } from '../win32';

// The real thing: PowerShell, CIM and netstat.
describe.runIf(process.platform === 'win32')(
  'the Windows process list',
  { timeout: 60_000 },
  () => {
    let child: ChildProcess | null = null;
    afterEach(() => child?.kill());
    const list = async () => (await win32.list())!;

    it('has this process, with its parent, start time, memory and command line', async () => {
      const rows = await list();
      const me = rows.find((r) => r.pid === process.pid)!;
      expect(me.ppid).toBe(process.ppid);
      expect(Math.abs(me.startedAt - (Date.now() - process.uptime() * 1000))).toBeLessThan(2_000);
      expect(me.command).toMatch(/electron/i);
      const { metric, bytesByPid } = await win32.memoryOf(rows, []);
      expect(metric).toBe('private');
      expect(bytesByPid.get(process.pid)).toBeGreaterThan(10 * 1024 * 1024);
    });

    it('has a command line beyond ASCII whole, and says of a child whose parent has ended whose it was', async () => {
      child = spawn('cmd.exe', ['/d', '/c', 'title æøå日本 & ping -n 60 127.0.0.1 >nul'], {
        windowsHide: true,
      });
      const { pid } = child;
      const ping = await vi.waitFor(
        async () => {
          const rows = await list();
          expect(rows.find((r) => r.pid === pid)?.command).toContain('æøå日本');
          const found = rows.find((r) => r.ppid === pid && /ping/i.test(r.command));
          expect(found).toBeDefined();
          return found!;
        },
        { timeout: 20_000, interval: 250 },
      );
      try {
        child.kill();
        await vi.waitFor(
          async () => {
            const orphan = (await list()).find((r) => r.pid === ping.pid);
            expect(orphan).toMatchObject({ ppid: 0, orphanOf: pid, startedAt: ping.startedAt });
          },
          { timeout: 20_000, interval: 250 },
        );
      } finally {
        process.kill(ping.pid);
      }
    });

    it('knows what a process listens on', async () => {
      const server = createServer().listen(0, '127.0.0.1');
      try {
        await new Promise((resolve) => server.once('listening', resolve));
        const { port } = server.address() as { port: number };
        expect((await win32.portsOf(new Set([process.pid]))).get(process.pid)).toContain(port);
      } finally {
        server.close();
      }
    });
  },
);
