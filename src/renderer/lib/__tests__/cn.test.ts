import { describe, it, expect } from 'vitest';
import { cn } from '../cn';

describe('cn', () => {
  it('lets a later text size win, and keeps a text colour beside it', () => {
    expect(cn('text-xs text-ink-2', 'text-base')).toBe('text-ink-2 text-base');
  });

  it('lets a later radius tier win', () => {
    expect(cn('rounded-md', 'rounded-xl')).toBe('rounded-xl');
  });

  it('lets a later motion duration win', () => {
    expect(cn('duration-quick', 'duration-calm')).toBe('duration-calm');
  });

  it('drops falsy inputs', () => {
    expect(cn('px-2', false, undefined, 'py-1')).toBe('px-2 py-1');
  });
});
