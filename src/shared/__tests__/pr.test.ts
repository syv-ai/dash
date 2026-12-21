import { describe, expect, it } from 'vitest';
import { ciOf, ciOfRead, type PrCheck } from '../pr';

const c = (state: PrCheck['state']) => ({ state });

describe('ciOf', () => {
  it('fails on any failure, then runs while any runs, else passes', () => {
    expect(ciOf([c('passing'), c('pending'), c('failing')])).toBe('failing');
    expect(ciOf([c('passing'), c('pending'), c('skipped')])).toBe('pending');
    expect(ciOf([c('passing'), c('skipped')])).toBe('passing');
    expect(ciOf([c('skipped')])).toBe('passing');
  });
  it('is null without checks', () => {
    expect(ciOf([])).toBeNull();
  });
});

describe('ciOfRead', () => {
  it('is the rollup when every check was read', () => {
    expect(ciOfRead([c('passing')], false)).toBe('passing');
    expect(ciOfRead([], false)).toBeNull();
  });
  it('keeps a failure or a run that was read, though some went unread', () => {
    expect(ciOfRead([c('passing'), c('failing')], true)).toBe('failing');
    expect(ciOfRead([c('passing'), c('pending')], true)).toBe('pending');
  });
  it('is unknown, never passing nor none, when what was read passes or nothing was', () => {
    expect(ciOfRead([c('passing'), c('skipped')], true)).toBe('unknown');
    expect(ciOfRead([], true)).toBe('unknown');
  });
});
