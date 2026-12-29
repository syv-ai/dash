// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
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
let open: MockInstance<typeof window.open>;
/** Whether the person has pressed anything, in a frame too, that was not used up. */
let isActive: boolean;
/** A `focusin` meanwhile reaches no one. */
let isUnheard = false;
// Before any of Dash's own, which listen on the window too.
window.addEventListener('focusin', (e) => isUnheard && e.stopImmediatePropagation(), true);

const command = (id: string, ...keys: string[]) => ({
  id,
  label: id,
  category: 'Test',
  keys: { darwin: keys, other: keys },
});

beforeEach(() => {
  isActive = false;
  vi.stubGlobal('navigator', {
    get userActivation() {
      return { isActive };
    },
  });
  open = vi.spyOn(window, 'open').mockImplementation(() => {
    isActive = false;
    return null;
  });
  tellMain = vi.fn();
  hear = new Map();
  window.electronAPI = makeElectronApiMock({
    'app:setFrameChords': tellMain,
    on: (channel: string, heard: (payload: unknown) => void) => {
      hear.set(channel, heard);
      return () => hear.delete(channel);
    },
  }) as unknown as typeof window.electronAPI;
  document.body.innerHTML =
    '<div data-pane="agent"><i tabindex="0"></i><iframe tabindex="0"></iframe></div>';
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
  open.mockRestore();
  vi.unstubAllGlobals();
});

const asked = () => (tellMain.mock.lastCall?.[0] as Chord[]).map(chordSpec);
const goInto = (el: HTMLElement) => {
  isActive = true;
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
  open.mockImplementation(() => {
    hadIt.push(document.activeElement === frame);
    return null;
  });
  hear.get('app:frameKey')!(CTRL_TAB);
  expect(hadIt[0]).toBe(true);
});

describe('a page the person has gone from', () => {
  let box: HTMLInputElement;
  const later = () => new Promise((done) => setTimeout(done, 5));
  /** By a press in it or by itself: the window hears no `focusin`, only that it lost the keyboard. */
  const pageTakesIt = async () => {
    isUnheard = true;
    frame.focus();
    isUnheard = false;
    window.dispatchEvent(new Event('blur'));
    await later();
  };

  beforeEach(async () => {
    box = document.body.appendChild(document.createElement('input'));
    box.focus();
    isActive = true;
    await pageTakesIt();
    expect(document.activeElement).toBe(frame);
    open.mockClear();
  });

  it('has its click used up before a press beside it takes the keyboard out', () => {
    box.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(open).toHaveBeenCalledOnce();
    open.mockClear();
    box.focus();
    box.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(open).not.toHaveBeenCalled();
  });

  it('has it used up as Dash or Tab takes the keyboard out', () => {
    window.dispatchEvent(new Event('focus'));
    expect(open).toHaveBeenCalledOnce();
    // The window comes back from another app.
    window.dispatchEvent(new Event('focus'));
    expect(open).toHaveBeenCalledOnce();
  });

  it('gives back what it asked for just before, to what had the keyboard', async () => {
    window.dispatchEvent(new Event('focus'));
    box.focus();
    await pageTakesIt();
    expect(document.activeElement).toBe(box);
  });

  it("gives it back to the task's pane where that is gone", async () => {
    window.dispatchEvent(new Event('focus'));
    box.focus();
    box.remove();
    const heal = vi.spyOn(focus, 'heal');
    await pageTakesIt();
    expect(document.activeElement).not.toBe(frame);
    expect(heal).toHaveBeenCalled();
  });

  it('has it again for a click in it, and where Dash gives it', async () => {
    window.dispatchEvent(new Event('focus'));
    box.focus();
    isActive = true;
    await pageTakesIt();
    expect(document.activeElement).toBe(frame);

    window.dispatchEvent(new Event('focus'));
    box.focus();
    window.dispatchEvent(new Event('blur'));
    frame.focus();
    await later();
    expect(isActive).toBe(false);
    expect(document.activeElement).toBe(frame);
  });
});
