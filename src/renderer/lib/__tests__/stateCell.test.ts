import { describe, expect, it, vi } from 'vitest';
import { stateCell } from '../stateCell';

describe('stateCell', () => {
  it('reads back two changes in one tick before their state lands', () => {
    const apply = vi.fn();
    const cell = stateCell<string>('files', apply);
    expect(cell.current()).toBe('files');
    cell.set('overview');
    cell.set('threads');
    expect(cell.current()).toBe('threads');
    expect(apply.mock.calls).toEqual([['overview'], ['threads']]);
  });
});
