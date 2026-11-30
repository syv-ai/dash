import { describe, expect, it } from 'vitest';
import { closesIn } from '../react';

describe('closesIn (useStartupWindow’s deadline)', () => {
  it('is open within the window from load, and closes at its end', () => {
    expect(closesIn(3_000, 1_000)).toBe(2_000);
    expect(closesIn(3_000, 2_999)).toBe(1);
  });

  it('is closed for good from the window’s end: mounted late, it waits for nothing', () => {
    expect(closesIn(3_000, 3_000)).toBeNull();
    expect(closesIn(3_000, 5_000)).toBeNull();
  });
});
