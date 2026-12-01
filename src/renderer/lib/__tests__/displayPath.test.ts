import { describe, expect, it } from 'vitest';
import { tildePath } from '../displayPath';

describe('tildePath', () => {
  it('shows the home folder as ~', () => {
    expect(tildePath('/Users/a/repos/x', '/Users/a')).toBe('~/repos/x');
    expect(tildePath('/Users/a', '/Users/a/')).toBe('~');
  });

  it('leaves other paths, and a home that is only a prefix, alone', () => {
    expect(tildePath('/Users/ab/x', '/Users/a')).toBe('/Users/ab/x');
    expect(tildePath('/tmp/x', '/Users/a')).toBe('/tmp/x');
    expect(tildePath('/tmp/x', '')).toBe('/tmp/x');
  });

  it('leaves every path alone under a root home', () => {
    expect(tildePath('/tmp/x', '/')).toBe('/tmp/x');
    expect(tildePath('C:\\x', 'C:\\')).toBe('C:\\x');
  });
});
