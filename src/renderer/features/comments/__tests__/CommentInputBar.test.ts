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
    const both = { canSwitch: true, canSend: true };
    expect(composerKey(key('Tab', { shiftKey: true }), both)).toBe('switchKind');
    expect(composerKey(key('Tab', { shiftKey: true }), { ...both, canSwitch: false })).toBeNull();
    expect(composerKey(key('Tab', { shiftKey: true, metaKey: true }), both)).toBeNull();
    expect(composerKey(key('Tab'), both)).toBeNull();
  });

  it('⌘↵ saves, ⌘⇧↵ saves and sends, Escape cancels', () => {
    const both = { canSwitch: true, canSend: true };
    expect(composerKey(key('Enter', { metaKey: true }), both)).toBe('submit');
    expect(composerKey(key('Enter', { metaKey: true, shiftKey: true }), both)).toBe('sendNow');
    expect(composerKey(key('Escape'), both)).toBe('cancel');
    expect(composerKey(key('N', { metaKey: true, shiftKey: true }), both)).toBeNull();
  });

  it('⌘⇧↵ saves where nothing can be sent (a comment)', () => {
    expect(
      composerKey(key('Enter', { metaKey: true, shiftKey: true }), {
        canSwitch: true,
        canSend: false,
      }),
    ).toBe('submit');
  });
});
