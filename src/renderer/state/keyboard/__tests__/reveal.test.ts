import { describe, expect, it } from 'vitest';
import type { Os } from '@renderer/lib';
import { holdStep, type HoldEvent, type HoldPhase } from '../reveal';

const down = (
  key: string,
  mods: Partial<{ meta: boolean; ctrl: boolean; alt: boolean; shift: boolean }> = {},
): HoldEvent => ({
  type: 'down',
  key: {
    key,
    metaKey: mods.meta ?? key === 'Meta',
    ctrlKey: mods.ctrl ?? key === 'Control',
    altKey: mods.alt ?? key === 'Alt',
    shiftKey: mods.shift ?? key === 'Shift',
  },
});
const up = (key: string): HoldEvent => ({ type: 'up', key });
const ELAPSED: HoldEvent = { type: 'elapsed' };

/** The phase after `events`, from idle. */
const run = (on: Os, ...events: HoldEvent[]): HoldPhase =>
  events.reduce<HoldPhase>((phase, e) => holdStep(phase, e, on), 'idle');

describe('holdStep', () => {
  it('shows once ⌥ alone is held past the wait on macOS, and hides on its release', () => {
    expect(run('darwin', down('Alt'))).toBe('held');
    expect(run('darwin', down('Alt'), ELAPSED)).toBe('shown');
    expect(run('darwin', down('Alt'), ELAPSED, up('Alt'))).toBe('idle');
  });

  it('holds Ctrl on Windows and Linux, where Alt alone opens the menu bar', () => {
    for (const on of ['win32', 'linux'] as const) {
      expect(run(on, down('Control'), ELAPSED)).toBe('shown');
      expect(run(on, down('Alt'), ELAPSED)).toBe('idle');
    }
    expect(run('darwin', down('Control'), ELAPSED)).toBe('idle');
  });

  it('never shows for a chord pressed before the wait ends (⌥B, Ctrl+Tab)', () => {
    expect(run('darwin', down('Alt'), down('b', { alt: true }), ELAPSED)).toBe('spent');
    expect(run('linux', down('Control'), down('Tab', { ctrl: true }), ELAPSED)).toBe('spent');
  });

  it('hides at any other key while shown, and stays hidden until the modifier is let go', () => {
    const typed = run('darwin', down('Alt'), ELAPSED, down('F9', { alt: true }));
    expect(typed).toBe('spent');
    expect(holdStep(typed, up('F9'), 'darwin')).toBe('spent');
    expect(holdStep(typed, ELAPSED, 'darwin')).toBe('spent');
    expect(holdStep(typed, up('Alt'), 'darwin')).toBe('idle');
  });

  it('counts a second modifier as another key: Shift, or AltGr reported as Ctrl then Alt', () => {
    expect(run('darwin', down('Alt'), down('Shift', { alt: true }), ELAPSED)).toBe('spent');
    expect(run('win32', down('Control'), down('Alt', { ctrl: true }), ELAPSED)).toBe('spent');
  });

  it('is no lone hold when another modifier was already down', () => {
    expect(run('darwin', down('Alt', { shift: true }), ELAPSED)).toBe('idle');
    expect(run('darwin', down('Meta'), ELAPSED)).toBe('idle');
  });

  it("keeps its phase through the modifier's auto-repeat", () => {
    expect(run('darwin', down('Alt'), down('Alt'), ELAPSED, down('Alt'))).toBe('shown');
  });

  it('ends at a pointer press (⌥-click) until the modifier is let go, and at a blur outright', () => {
    expect(run('darwin', down('Alt'), ELAPSED, { type: 'press' })).toBe('spent');
    expect(run('darwin', down('Alt'), { type: 'press' }, ELAPSED)).toBe('spent');
    expect(run('darwin', { type: 'press' })).toBe('idle');
    // The window losing focus may swallow the release.
    expect(run('darwin', down('Alt'), ELAPSED, { type: 'blur' })).toBe('idle');
    expect(run('darwin', down('Alt'), down('b', { alt: true }), { type: 'blur' })).toBe('idle');
  });
});
