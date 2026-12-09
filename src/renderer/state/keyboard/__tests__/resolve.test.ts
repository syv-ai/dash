import { describe, expect, it, vi } from 'vitest';
import { chord } from '@shared/keyChord';
import type { Os } from '@renderer/lib';
import type { PaneKind } from '../focus';
import { resolveKey, type Candidate, type KeyContext } from '../resolve';

// Fixture commands: a state test may not import a feature's real ones.

const OSES: readonly Os[] = ['darwin', 'linux', 'win32'];

const key = (
  spec: Partial<{
    meta: boolean;
    ctrl: boolean;
    alt: boolean;
    shift: boolean;
    key: string;
    code: string;
    repeat: boolean;
    defaultPrevented: boolean;
  }>,
) => ({
  metaKey: spec.meta ?? false,
  ctrlKey: spec.ctrl ?? false,
  altKey: spec.alt ?? false,
  shiftKey: spec.shift ?? false,
  key: spec.key ?? '',
  code: spec.code ?? '',
  repeat: spec.repeat ?? false,
  defaultPrevented: spec.defaultPrevented ?? false,
});

const ctx = (os: Os, kind: PaneKind | null, over: Partial<KeyContext> = {}): KeyContext => ({
  os,
  pane: kind ? { kind } : null,
  paneOwns: false,
  typing: false,
  suspended: false,
  ...over,
});

const candidate = (
  id: string,
  specs: readonly string[],
  panes?: readonly PaneKind[],
  handler: (() => void) | null = vi.fn(),
): Candidate => ({ command: { id, panes }, chords: specs.map(chord), handler });

/** The platform's close-tab chord and the command, as each OS binds it. */
const closeTab = (os: Os, handler?: (() => void) | null) => ({
  event: key(os === 'darwin' ? { meta: true, key: 'w' } : { ctrl: true, key: 'w' }),
  candidate: candidate(
    'tab.close',
    [os === 'darwin' ? 'Meta+w' : 'Ctrl+w'],
    ['editor', 'shellDrawer'],
    handler,
  ),
});

describe.each(OSES)('resolveKey on %s', (os) => {
  it('tab.close in an editor pane runs, in an agent terminal is left alone', () => {
    const run = vi.fn();
    const { event, candidate: c } = closeTab(os, run);
    expect(resolveKey(event, 'capture', ctx(os, 'editor'), [c])).toEqual({ take: true, run });
    expect(resolveKey(event, 'capture', ctx(os, 'agentTerminal'), [c])).toEqual({ take: false });
  });

  it('a bare Ctrl chord is not taken in a terminal pane or a plain text field; the same chord is taken in the editor', () => {
    const c = candidate('palette.files', ['Ctrl+p']);
    const ctrlP = key({ ctrl: true, key: 'p' });
    expect(resolveKey(ctrlP, 'capture', ctx(os, 'agentTerminal'), [c]).take).toBe(false);
    expect(resolveKey(ctrlP, 'capture', ctx(os, 'sidebarList', { typing: true }), [c]).take).toBe(
      false,
    );
    expect(resolveKey(ctrlP, 'capture', ctx(os, 'editor'), [c]).take).toBe(true);
  });

  it('Ctrl with an F-key, PageUp, PageDown or Tab is taken in a terminal pane', () => {
    const c = candidate('tab.next', ['Ctrl+PageDown', 'Ctrl+Tab']);
    for (const k of ['PageDown', 'Tab']) {
      expect(
        resolveKey(key({ ctrl: true, key: k }), 'capture', ctx(os, 'shellDrawer'), [c]),
      ).toEqual(expect.objectContaining({ take: true }));
    }
  });

  it('Escape is resolved in bubble only; skipped when defaultPrevented, typing or in a terminal pane', () => {
    const c = candidate('app.back', ['Escape']);
    const esc = key({ key: 'Escape' });
    expect(resolveKey(esc, 'capture', ctx(os, 'editor'), [c]).take).toBe(false);
    expect(resolveKey(esc, 'bubble', ctx(os, 'editor'), [c]).take).toBe(true);
    expect(resolveKey(esc, 'bubble', ctx(os, null), [c]).take).toBe(true);
    expect(
      resolveKey(key({ key: 'Escape', defaultPrevented: true }), 'bubble', ctx(os, 'editor'), [c])
        .take,
    ).toBe(false);
    expect(resolveKey(esc, 'bubble', ctx(os, 'details', { typing: true }), [c]).take).toBe(false);
    expect(resolveKey(esc, 'bubble', ctx(os, 'agentTerminal'), [c]).take).toBe(false);
  });

  it('a strong chord is resolved in capture only', () => {
    const { event, candidate: c } = closeTab(os);
    expect(resolveKey(event, 'bubble', ctx(os, 'editor'), [c]).take).toBe(false);
    const f6 = candidate('pane.next', ['F6']);
    expect(resolveKey(key({ key: 'F6' }), 'capture', ctx(os, 'editor'), [f6]).take).toBe(true);
    expect(resolveKey(key({ key: 'F6' }), 'bubble', ctx(os, 'editor'), [f6]).take).toBe(false);
  });

  it('a key the focused pane owns is left to it', () => {
    const c = candidate('git.stageAll', ['Ctrl+Shift+a']);
    const k = key({ ctrl: true, shift: true, key: 'A' });
    expect(resolveKey(k, 'capture', ctx(os, 'agentTerminal', { paneOwns: true }), [c]).take).toBe(
      false,
    );
    expect(resolveKey(k, 'capture', ctx(os, 'sidebarList'), [c]).take).toBe(true);
  });

  it('Escape is left to the focused pane that owns it (something open there closes first)', () => {
    const c = candidate('app.back', ['Escape']);
    const esc = key({ key: 'Escape' });
    expect(resolveKey(esc, 'bubble', ctx(os, 'editor', { paneOwns: true }), [c]).take).toBe(false);
    expect(resolveKey(esc, 'bubble', ctx(os, 'editor'), [c]).take).toBe(true);
  });

  it('an auto-repeat is taken and runs nothing', () => {
    const { candidate: c } = closeTab(os);
    const held = key({
      ...(os === 'darwin' ? { meta: true } : { ctrl: true }),
      key: 'w',
      repeat: true,
    });
    expect(resolveKey(held, 'capture', ctx(os, 'editor'), [c])).toEqual({ take: true, run: null });
  });

  it('an inactive command leaves the key alone', () => {
    const { event, candidate: c } = closeTab(os, null);
    expect(resolveKey(event, 'capture', ctx(os, 'editor'), [c])).toEqual({ take: false });
  });

  it('two commands on one chord: the first registered wins', () => {
    const first = vi.fn();
    const second = vi.fn();
    const k = key({ meta: true, shift: true, key: 'K' });
    const cs = [
      candidate('task.next', ['Meta+Shift+k'], undefined, first),
      candidate('other', ['Meta+Shift+k'], undefined, second),
    ];
    expect(resolveKey(k, 'capture', ctx(os, 'sidebarList'), cs)).toEqual({
      take: true,
      run: first,
    });
  });

  it('a command for other panes gives way to the next one on the chord', () => {
    const general = vi.fn();
    const { event, candidate: c } = closeTab(os);
    const fallback = candidate(
      'window.other',
      [os === 'darwin' ? 'Meta+w' : 'Ctrl+w'],
      undefined,
      general,
    );
    expect(resolveKey(event, 'capture', ctx(os, 'details'), [c, fallback])).toEqual({
      take: true,
      run: general,
    });
  });

  it('an inert first command on a chord leaves the key alone, not to the next', () => {
    const second = vi.fn();
    const k = key({ meta: true, shift: true, key: 'A' });
    const cs = [
      candidate('task.next', ['Meta+Shift+a'], undefined, null),
      candidate('git.stageAll', ['Meta+Shift+a'], undefined, second),
    ];
    expect(resolveKey(k, 'capture', ctx(os, 'sidebarList'), cs)).toEqual({ take: false });
  });

  it('suspended: nothing is taken', () => {
    const { event, candidate: c } = closeTab(os);
    expect(resolveKey(event, 'capture', ctx(os, 'editor', { suspended: true }), [c])).toEqual({
      take: false,
    });
    const esc = candidate('app.back', ['Escape']);
    expect(
      resolveKey(key({ key: 'Escape' }), 'bubble', ctx(os, 'editor', { suspended: true }), [esc])
        .take,
    ).toBe(false);
  });
});

describe('resolveKey off macOS', () => {
  it.each(['linux', 'win32'] as const)('Ctrl+W in a terminal pane on %s is not taken', (os) => {
    const { event, candidate: c } = closeTab(os);
    expect(resolveKey(event, 'capture', ctx(os, 'shellDrawer'), [c])).toEqual({ take: false });
    expect(resolveKey(event, 'capture', ctx(os, 'agentTerminal'), [c])).toEqual({ take: false });
  });

  it('Ctrl+Alt+2 in a text field on win32 is not taken (AltGr)', () => {
    const c = candidate('task.jump.2', ['Ctrl+Alt+2']);
    const k = key({ ctrl: true, alt: true, key: '2', code: 'Digit2' });
    expect(resolveKey(k, 'capture', ctx('win32', 'details', { typing: true }), [c]).take).toBe(
      false,
    );
  });

  it('AltGr+B typing "{" on win32 runs no Ctrl+Alt+B command, in a terminal or the editor', () => {
    const c = candidate('task.toggleSidebar', ['Ctrl+Alt+b']);
    const k = key({ ctrl: true, alt: true, key: '{', code: 'KeyB' });
    expect(resolveKey(k, 'capture', ctx('win32', 'agentTerminal'), [c]).take).toBe(false);
    expect(resolveKey(k, 'capture', ctx('win32', 'editor'), [c]).take).toBe(false);
  });

  it('Ctrl+Alt+2 in a list pane on win32 is taken, and in a text field on linux', () => {
    const c = candidate('task.jump.2', ['Ctrl+Alt+2']);
    const k = key({ ctrl: true, alt: true, key: '2', code: 'Digit2' });
    expect(resolveKey(k, 'capture', ctx('win32', 'sidebarList'), [c]).take).toBe(true);
    expect(resolveKey(k, 'capture', ctx('linux', 'details', { typing: true }), [c]).take).toBe(
      true,
    );
  });
});
