import { describe, expect, it } from 'vitest';
import { preferredIde } from '../usePreferredIde';

const ides = [
  { id: 'cursor', label: 'Cursor' },
  { id: 'vscode', label: 'VS Code' },
];

describe('preferredIde', () => {
  it('auto picks the first installed IDE and names it', () => {
    expect(preferredIde('auto', ides)).toEqual({ ideId: 'cursor', openLabel: 'Open in Cursor' });
  });

  it('a chosen IDE wins', () => {
    expect(preferredIde('vscode', ides).openLabel).toBe('Open in VS Code');
  });

  it('custom, or nothing installed, is the generic label', () => {
    expect(preferredIde('custom', ides)).toEqual({ ideId: null, openLabel: 'Open in IDE' });
    expect(preferredIde('auto', []).openLabel).toBe('Open in IDE');
  });

  it('a chosen IDE that is not detected keeps its id but the generic label', () => {
    expect(preferredIde('zed', ides)).toEqual({ ideId: 'zed', openLabel: 'Open in IDE' });
  });
});
