import { describe, expect, it, vi } from 'vitest';
import { composerKey, otherKind } from '../CommentInputBar';

vi.mock('@renderer/lib/os', () => ({ os: 'darwin' }));

const key = (k: string, mods: Partial<KeyboardEvent> = {}) => ({
  key: k,
  shiftKey: false,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  ...mods,
});

describe('otherKind', () => {
  it('flips a note to a comment and back', () => {
    expect(otherKind('note')).toBe('comment');
    expect(otherKind('comment')).toBe('note');
  });
});

describe('the composer’s keys', () => {
  it('Shift+Tab switches note ⇄ comment where both can be written, and leaves the field elsewhere', () => {
    expect(composerKey(key('Tab', { shiftKey: true }), true)).toBe('switchKind');
    expect(composerKey(key('Tab', { shiftKey: true }), false)).toBeNull();
    expect(composerKey(key('Tab', { shiftKey: true, metaKey: true }), true)).toBeNull();
    expect(composerKey(key('Tab'), true)).toBeNull();
  });

  it('⌘↵ saves, ⌘⇧↵ saves and sends, Escape cancels', () => {
    expect(composerKey(key('Enter', { metaKey: true }), true)).toBe('submit');
    expect(composerKey(key('Enter', { metaKey: true, shiftKey: true }), true)).toBe('sendNow');
    expect(composerKey(key('Escape'), true)).toBe('cancel');
    expect(composerKey(key('N', { metaKey: true, shiftKey: true }), true)).toBeNull();
  });
});
