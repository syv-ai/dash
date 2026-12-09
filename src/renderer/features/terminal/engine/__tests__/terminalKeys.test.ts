import { describe, it, expect } from 'vitest';
import { terminalKeyAction, terminalKeptKeys, type TerminalKeyEvent } from '../terminalKeys';

const key = (over: Partial<TerminalKeyEvent>): TerminalKeyEvent => ({
  type: 'keydown',
  key: '',
  code: '',
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  ...over,
});
const pane = { shellOnly: false, hasSelection: false, canFind: true };
const drawer = { ...pane, shellOnly: true };

describe('terminalKeyAction', () => {
  it('on macOS, ⌘C copies (the last selection too), ⌘V pastes, ⌘A selects all, ⌘F finds', () => {
    expect(terminalKeyAction(key({ code: 'KeyC', metaKey: true }), 'darwin', pane)).toEqual({
      kind: 'copy',
      explicit: true,
    });
    expect(terminalKeyAction(key({ code: 'KeyV', metaKey: true }), 'darwin', pane).kind).toBe(
      'paste',
    );
    expect(terminalKeyAction(key({ code: 'KeyA', metaKey: true }), 'darwin', pane).kind).toBe(
      'selectAll',
    );
    expect(terminalKeyAction(key({ code: 'KeyF', metaKey: true }), 'darwin', pane).kind).toBe(
      'find',
    );
  });

  it('off macOS, the same keys are on Ctrl+Shift (Ctrl+F for find) and ⌘ does nothing', () => {
    for (const os of ['linux', 'win32'] as const) {
      expect(terminalKeyAction(key({ code: 'KeyV', metaKey: true }), os, pane).kind).toBe('pass');
      expect(
        terminalKeyAction(key({ code: 'KeyV', ctrlKey: true, shiftKey: true }), os, pane).kind,
      ).toBe('paste');
      expect(terminalKeyAction(key({ code: 'KeyF', ctrlKey: true }), os, pane).kind).toBe('find');
    }
  });

  it('plain Ctrl+C copies only a selection, and is SIGINT for xterm otherwise', () => {
    const ctrlC = key({ code: 'KeyC', ctrlKey: true });
    expect(terminalKeyAction(ctrlC, 'darwin', { ...pane, hasSelection: true })).toEqual({
      kind: 'copy',
      explicit: false,
    });
    expect(terminalKeyAction(ctrlC, 'darwin', pane).kind).toBe('pass');
  });

  it('find passes to xterm when no find bar is wired', () => {
    const f = key({ code: 'KeyF', metaKey: true });
    expect(terminalKeyAction(f, 'darwin', { ...pane, canFind: false }).kind).toBe('pass');
  });

  it('on macOS, ⌥← moves a drawer shell back a word, and an agent pane keeps xterm’s encoding', () => {
    const optLeft = key({ key: 'ArrowLeft', altKey: true });
    expect(terminalKeyAction(optLeft, 'darwin', drawer)).toEqual({ kind: 'input', data: '\x1bb' });
    expect(terminalKeyAction(optLeft, 'darwin', pane).kind).toBe('pass');
    expect(terminalKeyAction(optLeft, 'linux', drawer).kind).toBe('pass');
  });

  it('a keyup is always xterm’s', () => {
    const up = key({ type: 'keyup', key: 'Enter', shiftKey: true });
    expect(terminalKeyAction(up, 'darwin', pane).kind).toBe('pass');
  });
});

describe('terminalKeptKeys', () => {
  it.each(['darwin', 'linux', 'win32'] as const)(
    'lists on %s only keys the terminal takes',
    (os) => {
      for (const { does, chord: c } of terminalKeptKeys(os)) {
        const letter = /^[a-z]$/.test(c.key) ? `Key${c.key.toUpperCase()}` : c.key;
        const e = key({
          key: c.key,
          code: letter,
          metaKey: c.meta,
          ctrlKey: c.ctrl,
          shiftKey: c.shift,
          altKey: c.alt,
        });
        const action = terminalKeyAction(e, os, { ...pane, hasSelection: true });
        expect([does, action.kind]).not.toEqual([does, 'pass']);
      }
    },
  );
});
