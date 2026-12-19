import { describe, expect, it } from 'vitest';
import {
  hintPlace,
  onePerChord,
  spreadHints,
  type HintScreen,
  type HintTarget,
} from '../shortcut-hints';

/*
 * Which controls show their shortcut while the reveal key is held, read off
 * fake elements in Node. Over CDP the smoke run checks it on the real page
 * (scripts/smoke/shortcutHints.mjs).
 */

interface Fake extends HintTarget {
  name: string;
}

function control(
  name: string,
  {
    rect = { left: 10, top: 10, width: 24, height: 24 },
    visible = true,
    inert = false,
    disabled = false,
  } = {},
): Fake {
  const el: Fake = {
    name,
    getBoundingClientRect: () => ({
      ...rect,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
    }),
    checkVisibility: () => visible,
    closest: (selector: string) => (selector === '[inert]' && inert ? {} : null),
    matches: () => disabled,
    contains: (other) => other === el,
  };
  return el;
}

/** A 400×300 window where a press lands on `hit` (default: whatever is asked about). */
function screen(
  { layer, hit }: { layer?: Fake; hit?: (x: number, y: number) => unknown } = {},
  asked?: Fake,
): HintScreen {
  return {
    layer,
    at: (x, y) => (hit ? hit(x, y) : asked),
    width: 400,
    height: 300,
  };
}

const place = (el: Fake, opts?: Parameters<typeof screen>[0]) => hintPlace(el, screen(opts, el));

describe('hintPlace', () => {
  it("anchors a shown, pressable control's hint to its middle and its edges", () => {
    expect(place(control('Settings'))).toEqual({ x: 22, top: 10, bottom: 34 });
  });

  it('skips a control greyed out, inert or hidden (display, visibility, opacity)', () => {
    expect(place(control('off', { disabled: true }))).toBeNull();
    expect(place(control('inert', { inert: true }))).toBeNull();
    expect(place(control('hidden', { visible: false }))).toBeNull();
    expect(
      place(control('empty', { rect: { left: 10, top: 10, width: 0, height: 0 } })),
    ).toBeNull();
  });

  it('skips a control off the window or scrolled out of its list (a press there lands elsewhere)', () => {
    expect(
      place(control('below', { rect: { left: 10, top: 320, width: 24, height: 24 } })),
    ).toBeNull();
    const row = control('row');
    expect(hintPlace(row, screen({ hit: () => control('the list') }))).toBeNull();
    expect(hintPlace(row, screen({ hit: () => null }))).toBeNull();
  });

  it('places a control whose centre lands on its own icon', () => {
    const button = control('button');
    const icon = control('icon');
    button.contains = (other) => other === button || other === icon;
    expect(hintPlace(button, screen({ hit: () => icon }))).toEqual({ x: 22, top: 10, bottom: 34 });
  });

  it('with a dialog, menu or popover open, places only the controls inside it', () => {
    const behind = control('behind');
    const inside = control('inside');
    const dialog = control('dialog');
    dialog.contains = (other) => other === inside;
    expect(place(behind, { layer: dialog })).toBeNull();
    expect(place(inside, { layer: dialog })).toEqual({ x: 22, top: 10, bottom: 34 });
  });
});

describe('spreadHints', () => {
  /** A 24px-tall control whose bottom edge is at `bottom`, its hint 20px tall. */
  const box = (x: number, bottom: number, width = 30) => ({
    x,
    top: bottom - 24,
    bottom,
    width,
    height: 20,
  });

  it('stands each hint clear below its control', () => {
    expect(spreadHints([box(50, 50), box(150, 50), box(50, 150)], 400, 300)).toEqual([
      { x: 50, y: 64 },
      { x: 150, y: 64 },
      { x: 50, y: 164 },
    ]);
  });

  it('stands a hint above its control where the window ends below it', () => {
    expect(spreadHints([box(50, 295)], 400, 300)[0]).toEqual({ x: 50, y: 257 });
  });

  it('moves neighbours on one line apart, in their order', () => {
    const [a, b, c] = spreadHints([box(126, 50), box(100, 50), box(152, 55)], 400, 300);
    expect(b!.x).toBe(100);
    expect(a!.x).toBe(134);
    expect(c!.x).toBe(168);
  });

  it('keeps every hint inside the window', () => {
    const [a, b] = spreadHints([box(390, 295), box(395, 295)], 400, 300);
    expect(b!.x + 15).toBeLessThanOrEqual(396);
    expect(a!.x + 15).toBeLessThanOrEqual(b!.x - 15 - 4);
    expect(spreadHints([box(3, 3)], 400, 300)[0]).toEqual({ x: 19, y: 17 });
  });
});

describe('onePerChord', () => {
  it('keeps one hint per chord, on the smallest control that has it', () => {
    const rail = { keys: ['⌘', '⌥', 'B'], area: 40 * 600 };
    const button = { keys: ['⌘', '⌥', 'B'], area: 24 * 24 };
    const other = { keys: ['⌘', 'B'], area: 24 * 24 };
    expect(onePerChord([rail, other, button])).toEqual([button, other]);
  });
});
