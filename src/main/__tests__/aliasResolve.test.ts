import { describe, it, expect } from 'vitest';
import { resolveAlias } from '../aliasResolve';

describe('resolveAlias', () => {
  it('maps @shared/ to the shared folder beside main', () => {
    expect(resolveAlias('@shared/a', '/d/main')).toBe('/d/shared/a');
  });

  it('maps @main/ into main', () => {
    expect(resolveAlias('@main/services/x', '/d/main')).toBe('/d/main/services/x');
  });

  it('leaves the removed @/ alias alone', () => {
    expect(resolveAlias('@/x', '/d/main')).toBe('@/x');
  });

  it('leaves relative and package requests alone', () => {
    expect(resolveAlias('./x', '/d/main')).toBe('./x');
    expect(resolveAlias('electron', '/d/main')).toBe('electron');
  });

  it('keeps a Windows folder’s separators', () => {
    expect(resolveAlias('@shared/a', 'C:\\d\\main')).toBe('C:\\d\\shared/a');
    expect(resolveAlias('@main/x', 'C:\\d\\main')).toBe('C:\\d\\main/x');
  });
});
