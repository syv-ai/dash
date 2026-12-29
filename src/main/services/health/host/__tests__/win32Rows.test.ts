import { describe, expect, it } from 'vitest';
import { parseWin32Rows } from '../win32Rows';

/** 2026-12-29T04:45:20.476Z, as Windows counts it. */
const START = 134429931204766230n;
const line = (pid: number, ppid: number, afterMs: number, command = `run ${pid}.exe`) =>
  [pid, ppid, START + BigInt(afterMs * 10_000), 19922944, 32088064, command].join('\t');
const parents = (...lines: string[]) =>
  parseWin32Rows(lines).map(({ pid, ppid, orphanOf }) => [pid, ppid, orphanOf]);

describe('parseWin32Rows', () => {
  it('reads what the helper printed on windows-2022', () => {
    const node = '"C:\\hostedtoolcache\\windows\\node\\24.24.0\\x64\\node.exe" C:\\t\\loop.cjs ';
    expect(
      parseWin32Rows([
        `\uFEFF1532\t0\t${START}\t19922944\t32088064\t${node}`,
        '0\t0\t134429931204766230\t61440\t8192\t',
        '4\t0\t134429931204766230\t45056\t151552\t',
        'Get-CimInstance : Access denied',
      ]),
    ).toEqual([
      {
        pid: 1532,
        ppid: 0,
        startedAt: Date.parse('2026-12-29T04:45:20.477Z'),
        isStartExact: true,
        privateBytes: 19922944,
        rssKb: 31336,
        leadsSession: false,
        command: node.trimEnd(),
      },
      expect.objectContaining({ pid: 4, command: '' }),
    ]);
  });

  it('takes the parent a process names for its own while that one runs', () => {
    expect(parents(line(10, 0, 0), line(11, 10, 0), line(12, 11, 5))).toEqual([
      [10, 0, undefined],
      [11, 10, undefined],
      [12, 11, undefined],
    ]);
  });

  it('gives a process whose parent has ended none, and says whose it was', () => {
    expect(parents(line(12, 11, 5))).toEqual([[12, 0, 11]]);
  });

  it('takes no process for a parent that got its pid since, by a tenth of a millisecond too', () => {
    const later = [11, 0, START + 1_000n, 1, 1, 'other.exe'].join('\t');
    expect(parents(line(12, 11, 0), later)).toEqual([
      [12, 0, 11],
      [11, 0, undefined],
    ]);
  });
});
