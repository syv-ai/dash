import { describe, expect, it } from 'vitest';
import { expectLinear } from '@main/utils/__tests__/helpers/linearTime';
import { parsePs } from '../ps';

describe('parsePs', () => {
  const at = Date.UTC(2026, 11, 1, 3, 28, 25);

  it("reads macOS's lines, start times as UTC", () => {
    const out = [
      '    1     0 Ss    11904 Sun Dec 13 13:47:02 2026     /sbin/launchd',
      '  313     1 S+     2048 Tue Dec  1 03:28:25 2026     node -e "a  b"  ',
      '  314     1 R        64 Tue Dec  1 03:28:25 2026     /Applications/Dash Helper (GPU).app/x',
      '  315     1 S         0 Tue Dec  1 03:28:25 2026',
      '    7     1 S         0 garbage',
      '    8     1  2048 Tue Dec  1 03:28:25 2026     no state',
      '',
    ].join('\n');
    expect(parsePs(out)).toEqual([
      {
        pid: 1,
        ppid: 0,
        rssKb: 11904,
        startedAt: Date.UTC(2026, 11, 13, 13, 47, 2),
        leadsSession: true,
        command: '/sbin/launchd',
      },
      {
        pid: 313,
        ppid: 1,
        rssKb: 2048,
        startedAt: at,
        leadsSession: false,
        command: 'node -e "a  b"',
      },
      {
        pid: 314,
        ppid: 1,
        rssKb: 64,
        startedAt: at,
        leadsSession: false,
        command: '/Applications/Dash Helper (GPU).app/x',
      },
      { pid: 315, ppid: 1, rssKb: 0, startedAt: at, leadsSession: false, command: '' },
    ]);
  });

  it("reads procps's lines", () => {
    const out = [
      '      2       0 I<       0 Tue Dec  1 03:28:25 2026 [kworker/0:0H]',
      ' 184213    2411 Sl+  91500 Tue Dec  1 03:28:25 2026 /usr/bin/node /srv/my app/server.js',
    ].join('\n');
    expect(parsePs(out)).toEqual([
      { pid: 2, ppid: 0, rssKb: 0, startedAt: at, leadsSession: false, command: '[kworker/0:0H]' },
      {
        pid: 184213,
        ppid: 2411,
        rssKb: 91500,
        startedAt: at,
        leadsSession: false,
        command: '/usr/bin/node /srv/my app/server.js',
      },
    ]);
  });

  it.each([
    ['Ss', true],
    ['Ss+', true],
    ['SNs', true],
    ['Ssl', true],
    ['S', false],
    ['S+', false],
    ['R', false],
    ['S<', false],
    ['Sl', false],
  ])('reads from the state %s whether it leads a session: %s', (stat, leadsSession) => {
    expect(parsePs(`7 1 ${stat} 0 Tue Dec  1 03:28:25 2026 sh`)).toMatchObject([{ leadsSession }]);
  });

  it.each([
    ['', {}],
    ['7 ', { pgid: 7 }],
    ['7 6 ', { pgid: 7, sid: 6 }],
  ])('reads the process group and the kernel session where they stand: "%s"', (ids, read) => {
    const [row] = parsePs(`7 1 ${ids}Ss 5 Tue Dec  1 03:28:25 2026 sh`);
    expect(row).toEqual({
      pid: 7,
      ppid: 1,
      ...read,
      rssKb: 5,
      startedAt: Date.UTC(2026, 11, 1, 3, 28, 25),
      leadsSession: true,
      command: 'sh',
    });
  });

  it('reads a command that holds a Unicode line separator', () => {
    const line = (pid: number, command: string) =>
      `${pid} 1 S 0 Tue Dec  1 03:28:25 2026 ${command}`;
    const out = [line(7, 'node -e a\u2028b'), line(8, 'node -e a\u2029b')].join('\n');
    expect(parsePs(out).map((r) => [r.pid, r.command])).toEqual([
      [7, 'node -e a\u2028b'],
      [8, 'node -e a\u2029b'],
    ]);
  });

  it('leaves out a zombie, which has ended', () => {
    const out = [
      ' 10 1 Z 0 Tue Dec  1 03:28:25 2026 (node)',
      ' 11 1 Zs 0 Tue Dec  1 03:28:25 2026 [sh] <defunct>',
      ' 12 1 S 0 Tue Dec  1 03:28:25 2026 sh',
    ].join('\n');
    expect(parsePs(out).map((r) => r.pid)).toEqual([12]);
  });

  it('reads a command with a long run of spaces in linear time', () => {
    expectLinear(
      (n) => `1 2 S 3 Tue Dec  1 03:28:25 2026 a${' '.repeat(n)}b\rc`,
      (out) => parsePs(out),
    );
  });
});
