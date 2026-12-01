import { describe, expect, it, vi } from 'vitest';
import type { Os } from '@renderer/lib';
import { onMessageKey } from '../CommitPopover';

const m = vi.hoisted(() => ({ os: 'linux' as Os }));
vi.mock('@renderer/lib/os', () => ({
  get os() {
    return m.os;
  },
}));

/** A key in the commit message, and whether it committed. */
function press(os: Os, key: Partial<KeyboardEvent>) {
  m.os = os;
  const commit = vi.fn();
  const preventDefault = vi.fn();
  const e = {
    key: 'Enter',
    metaKey: false,
    ctrlKey: false,
    preventDefault,
    stopPropagation: vi.fn(),
    ...key,
  };
  onMessageKey(e, commit);
  return {
    committed: commit.mock.calls.length > 0,
    prevented: preventDefault.mock.calls.length > 0,
  };
}

describe('CommitPopover message keys', () => {
  it('commits on Ctrl+Enter off macOS', () => {
    expect(press('linux', { ctrlKey: true })).toEqual({ committed: true, prevented: true });
    expect(press('win32', { ctrlKey: true }).committed).toBe(true);
  });

  it('commits on ⌘Enter on macOS, where Ctrl+Enter stays in the field', () => {
    expect(press('darwin', { metaKey: true }).committed).toBe(true);
    expect(press('darwin', { ctrlKey: true }).committed).toBe(false);
  });

  it('leaves a plain Enter to the message', () => {
    expect(press('linux', {})).toEqual({ committed: false, prevented: false });
  });
});
