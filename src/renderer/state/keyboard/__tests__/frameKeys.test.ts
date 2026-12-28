// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { chordSpec, type Chord, type FrameKey } from '@shared/keyChord';
import { runInit, type Teardown } from '@renderer/platform';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { commands } from '../commands';
import { focus } from '../focus';
import { frameKeysModule } from '../frameKeys';
import { keyboardModule } from '../module';

const run = vi.fn();
let tellMain: ReturnType<typeof vi.fn>;
/** Main's words to the window. */
let hear: Map<string, (payload: unknown) => void>;
let stops: Teardown[];
let frame: HTMLIFrameElement;

const command = (id: string, ...keys: string[]) => ({
  id,
  label: id,
  category: 'Test',
  keys: { darwin: keys, other: keys },
});

beforeEach(() => {
  tellMain = vi.fn();
  hear = new Map();
  window.electronAPI = makeElectronApiMock({
    'app:setFrameChords': tellMain,
    on: (channel: string, heard: (payload: unknown) => void) => {
      hear.set(channel, heard);
      return () => hear.delete(channel);
    },
  }) as unknown as typeof window.electronAPI;
  document.body.innerHTML = '<div data-pane="agent"><iframe tabindex="0"></iframe></div>';
  frame = document.querySelector('iframe')!;
  const el = document.querySelector<HTMLElement>('[data-pane]')!;
  stops = [
    runInit(keyboardModule.init),
    runInit(frameKeysModule.init),
    focus.register({ id: 'agent', kind: 'agentTerminal', el }),
    commands.register([
      { ...command('test.switch', 'Ctrl+Tab'), run },
      { ...command('test.inert', 'Meta+j'), enabled: () => false, run },
      { ...command('test.escape', 'Escape'), run },
      // The terminal's own there, and a field's.
      { ...command('test.bare', 'Ctrl+e'), run },
      { ...command('test.elsewhere', 'Meta+u'), panes: ['editor'], run },
      { ...command('test.unanswered', 'Meta+y') },
    ]),
  ];
});
afterEach(() => {
  for (const stop of stops.reverse()) stop();
  run.mockReset();
});

const asked = () => (tellMain.mock.lastCall?.[0] as Chord[]).map(chordSpec);
const goInto = (el: HTMLElement) => {
  el.focus();
  window.dispatchEvent(new Event('blur'));
};

it('asks main for the chords Dash takes there as the keyboard goes into a frame', () => {
  goInto(frame);
  expect(asked()).toEqual(expect.arrayContaining(['Ctrl+Tab', 'Meta+j', 'F6']));
  for (const left of ['Escape', 'Ctrl+e', 'Meta+u', 'Meta+y']) expect(asked()).not.toContain(left);
});

it('asks for nothing as the whole window loses the keyboard', () => {
  window.dispatchEvent(new Event('blur'));
  expect(tellMain).not.toHaveBeenCalled();
});

const CTRL_TAB: FrameKey = {
  ...{ key: 'Tab', code: 'Tab', ctrlKey: true, repeat: false },
  ...{ metaKey: false, altKey: false, shiftKey: false },
};
const pressInFrame = (key: Partial<FrameKey> = {}) =>
  hear.get('app:frameKey')!({ ...CTRL_TAB, ...key });
const letGo = async (key: string, held: KeyboardEventInit = {}) => {
  window.dispatchEvent(new KeyboardEvent('keyup', { key, ...held }));
  await new Promise((done) => setTimeout(done));
};

it('runs the command of a chord pressed in a frame, once for as long as it is held', () => {
  goInto(frame);
  pressInFrame();
  pressInFrame({ repeat: true });
  expect(run).toHaveBeenCalledTimes(1);
});

it('has the keyboard, in the same pane, until the chord is let go, and gives it back', async () => {
  goInto(frame);
  pressInFrame();
  expect(document.activeElement).not.toBe(frame);
  expect(focus.pane()?.id).toBe('agent');
  await letGo('Tab', { ctrlKey: true });
  expect(document.activeElement).not.toBe(frame);
  await letGo('Control');
  expect(document.activeElement).toBe(frame);
});

it('leaves the keyboard where the command put it, and gives it back from there', async () => {
  const box = document.body.appendChild(document.createElement('input'));
  let before: Element | null = null;
  run.mockImplementation(() => {
    before = document.activeElement;
    box.focus();
  });
  goInto(frame);
  pressInFrame();
  await letGo('Control');
  expect(document.activeElement).toBe(box);
  // As a dialog does that closes.
  (before as HTMLElement | null)?.focus();
  expect(document.activeElement).toBe(frame);
});

it('uses up the click in the page before it takes the keyboard out, or the page takes it back', () => {
  goInto(frame);
  const hadIt: boolean[] = [];
  const open = vi.spyOn(window, 'open').mockImplementation(() => {
    hadIt.push(document.activeElement === frame);
    return null;
  });
  hear.get('app:frameKey')!(CTRL_TAB);
  expect(hadIt).toEqual([true]);
  open.mockRestore();
});
