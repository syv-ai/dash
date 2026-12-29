import { execFileSync } from 'child_process';
import { describe, expect, it } from 'vitest';
import { FOOTPRINT_PERL, footprintOrRss, parseFootprints } from '../footprint';
import { SYSTEM_PERL } from '../perl';

describe('parseFootprints', () => {
  it('reads pid and bytes, skipping anything else', () => {
    const out = ['42 470369336', '7 6619136', '', 'Argument "x" isn\'t numeric', '9 x'].join('\n');
    expect(parseFootprints(out)).toEqual(
      new Map([
        [42, 470369336],
        [7, 6619136],
      ]),
    );
  });
});

describe('FOOTPRINT_PERL', () => {
  it.runIf(process.platform === 'darwin')('reads this process and skips a pid that is gone', () => {
    const out = execFileSync(SYSTEM_PERL, ['-e', FOOTPRINT_PERL, String(process.pid), '999999']);
    const got = parseFootprints(String(out));
    expect([...got.keys()]).toEqual([process.pid]);
    // A live Node process holds at least a few MB and nowhere near its virtual size.
    expect(got.get(process.pid)).toBeGreaterThan(4 * 1024 * 1024);
    expect(got.get(process.pid)).toBeLessThan(process.memoryUsage().rss * 4);
  });
});

describe('footprintOrRss', () => {
  it('takes the footprint where it was read and RSS for the rest', () => {
    const rows = [200, 201].map((pid) => ({
      pid,
      ppid: 1,
      rssKb: 30,
      startedAt: 0,
      leadsSession: false,
      command: '',
    }));
    const got = footprintOrRss(rows, new Map([[200, 123]]));
    expect(got.get(200)).toBe(123);
    expect(got.get(201)).toBe(30 * 1024);
  });
});
