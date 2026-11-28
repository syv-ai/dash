import { describe, expect, it, vi } from 'vitest';
import { inertHandlers } from '../IconButton';

const event = (key?: string) => ({
  key: key ?? '',
  preventDefault: vi.fn(),
  stopPropagation: vi.fn(),
});

describe('a disabled IconButton', () => {
  it('swallows a click and stops it at the button', () => {
    const e = event();
    inertHandlers.onClick(e);
    expect(e.preventDefault).toHaveBeenCalledOnce();
    expect(e.stopPropagation).toHaveBeenCalledOnce();
  });

  it.each(['Enter', ' '])('swallows %j, the key that would click it', (key) => {
    const e = event(key);
    inertHandlers.onKeyDown(e);
    expect(e.preventDefault).toHaveBeenCalledOnce();
    expect(e.stopPropagation).toHaveBeenCalledOnce();
  });

  it('lets other keys through (Tab moves on)', () => {
    const e = event('Tab');
    inertHandlers.onKeyDown(e);
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(e.stopPropagation).not.toHaveBeenCalled();
  });
});
