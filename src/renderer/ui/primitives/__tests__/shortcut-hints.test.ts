import { describe, expect, it } from 'vitest';
import { hintPlace, spreadHints, type HintScreen, type HintTarget } from '../shortcut-hints';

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
  it("places a shown, pressable control's hint on the middle of its bottom edge", () => {
    expect(place(control('Settings'))).toEqual({ x: 22, y: 34 });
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
    expect(hintPlace(button, screen({ hit: () => icon }))).toEqual({ x: 22, y: 34 });
  });

  it('with a dialog, menu or popover open, places only the controls inside it', () => {
    const behind = control('behind');
    const inside = control('inside');
    const dialog = control('dialog');
    dialog.contains = (other) => other === inside;
    expect(place(behind, { layer: dialog })).toBeNull();
    expect(place(inside, { layer: dialog })).toEqual({ x: 22, y: 34 });
  });
});

describe('spreadHints', () => {
  const box = (x: number, y: number, width = 30) => ({ x, y, width, height: 20 });

  it('leaves hints that do not touch where they are', () => {
    expect(spreadHints([box(50, 50), box(150, 50), box(50, 150)], 400, 300)).toEqual([
      { x: 50, y: 50 },
      { x: 150, y: 50 },
      { x: 50, y: 150 },
    ]);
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
    expect(a!.y).toBe(286);
    expect(spreadHints([box(3, 3)], 400, 300)[0]).toEqual({ x: 19, y: 14 });
  });
});
