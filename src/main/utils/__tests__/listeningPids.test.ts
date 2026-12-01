import { afterEach, describe, expect, it, vi } from 'vitest';

type Done = (err: Error | null, stdout: string) => void;
const ran = vi.hoisted(() => [] as { file: string; args: string[]; done: Done }[]);
vi.mock('child_process', () => ({
  execFile: (file: string, args: string[], _opts: unknown, done: Done) => {
    ran.push({ file, args, done });
  },
}));

import { listeningPids, netstatListeners } from '../listeningPids';

const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
const onPlatform = (name: NodeJS.Platform) =>
  Object.defineProperty(process, 'platform', { ...platform, value: name });

afterEach(() => {
  ran.length = 0;
  Object.defineProperty(process, 'platform', platform);
});

/** `netstat -ano` as Windows prints it, CRLF, a German state column on one line. */
const NETSTAT = [
  '',
  'Active Connections',
  '',
  '  Proto  Local Address          Foreign Address        State           PID',
  '  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       1012',
  '  TCP    0.0.0.0:3100           0.0.0.0:0              LISTENING       5120',
  '  TCP    127.0.0.1:3100         127.0.0.1:52011        ESTABLISHED     5120',
  '  TCP    127.0.0.1:52011        127.0.0.1:3100         ESTABLISHED     8800',
  '  TCP    0.0.0.0:31000          0.0.0.0:0              LISTENING       6000',
  '  TCP    [::]:3100              [::]:0                 ABHÖREN         5120',
  '  TCP    [::1]:3100             [::]:0                 LISTENING       5300',
  '  UDP    0.0.0.0:3100           *:*                                    7000',
  '  TCP    0.0.0.0:3100           0.0.0.0:0              LISTENING       0',
].join('\r\n');

describe('netstatListeners', () => {
  it('reads the pids listening on the port, once each, over IPv4 and IPv6', () => {
    expect(netstatListeners(NETSTAT, 3100)).toEqual([5120, 5300]);
  });

  it('skips a client connected to the port, a longer port, UDP and pid 0', () => {
    const pids = netstatListeners(NETSTAT, 3100);
    expect(pids).not.toContain(8800);
    expect(pids).not.toContain(6000);
    expect(pids).not.toContain(7000);
    expect(pids).not.toContain(0);
  });

  it('finds nothing when nothing listens', () => {
    expect(netstatListeners(NETSTAT, 4000)).toEqual([]);
  });
});

describe('listeningPids', () => {
  it('asks lsof for listeners only off Windows', async () => {
    onPlatform('darwin');
    const pids = listeningPids(3100);
    expect(ran[0]).toMatchObject({ file: 'lsof', args: ['-ti', 'tcp:3100', '-sTCP:LISTEN'] });
    ran[0]!.done(null, '5120\n5300\n');
    expect(await pids).toEqual([5120, 5300]);
  });

  it('reads netstat on Windows', async () => {
    onPlatform('win32');
    const pids = listeningPids(3100);
    expect(ran[0]).toMatchObject({ file: 'netstat', args: ['-ano'] });
    ran[0]!.done(null, NETSTAT);
    expect(await pids).toEqual([5120, 5300]);
  });

  it('finds nothing when the tool fails (lsof exits 1 on no listener)', async () => {
    onPlatform('linux');
    const pids = listeningPids(3100);
    ran[0]!.done(new Error('exit 1'), '');
    expect(await pids).toEqual([]);
  });
});
