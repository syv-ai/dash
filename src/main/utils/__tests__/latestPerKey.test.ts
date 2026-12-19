import { describe, expect, it, vi } from 'vitest';
import { latestPerKey } from '../latestPerKey';

describe('latestPerKey', () => {
  it('ends the item running under a key when another starts there, and no other key’s', () => {
    const end = vi.fn();
    const runs = latestPerKey<string>(end);
    runs.start('a', 'first');
    runs.start('b', 'other');
    runs.start('a', 'second');
    expect(end.mock.calls).toEqual([['first']]);
  });

  it('forgets an item once done, so the next start ends nothing; a done for an older one is ignored', () => {
    const end = vi.fn();
    const runs = latestPerKey<string>(end);
    runs.start('a', 'first');
    runs.start('a', 'second');
    runs.done('a', 'first');
    runs.start('a', 'third');
    expect(end.mock.calls).toEqual([['first'], ['second']]);
    runs.done('a', 'third');
    runs.start('a', 'fourth');
    expect(end).toHaveBeenCalledTimes(2);
  });
});
