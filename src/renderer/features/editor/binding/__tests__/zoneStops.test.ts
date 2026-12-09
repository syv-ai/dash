import { describe, expect, it } from 'vitest';
import { stepFromStop, stopFromLine, type Lines } from '../zoneStops';

/** A 20-line file with `hidden` lines folded away. */
const file = (hidden: readonly number[] = []): Lines => ({
  count: 20,
  visible: (line) => !hidden.includes(line),
});
const at = (...afterLines: number[]) => afterLines.map((afterLine) => ({ afterLine }));

describe('stopFromLine: an arrow from a code line onto a bubble', () => {
  it('lands on the bubble right below the line going down, and on none from further up', () => {
    const stops = at(4, 12);
    expect(stopFromLine(stops, 4, 1, file())).toBe(0);
    expect(stopFromLine(stops, 3, 1, file())).toBe(-1);
    expect(stopFromLine(stops, 12, 1, file())).toBe(1);
  });

  it('lands on the bubble right above the line going up, and on none from further down', () => {
    const stops = at(4, 12);
    expect(stopFromLine(stops, 5, -1, file())).toBe(0);
    expect(stopFromLine(stops, 6, -1, file())).toBe(-1);
    expect(stopFromLine(stops, 4, -1, file())).toBe(-1);
  });

  it('enters a stack at the bubble nearest the line it comes from', () => {
    const stops = at(4, 4, 4);
    expect(stopFromLine(stops, 4, 1, file())).toBe(0);
    expect(stopFromLine(stops, 5, -1, file())).toBe(2);
  });

  it('reaches a bubble above the first line going up from it', () => {
    expect(stopFromLine(at(0), 1, -1, file())).toBe(0);
    expect(stopFromLine(at(0), 1, 1, file())).toBe(-1);
  });

  it('reaches a bubble below the last line going down from it', () => {
    expect(stopFromLine(at(20), 20, 1, file())).toBe(0);
  });

  it('passes over a bubble folded away with its lines, and stops at one under the fold', () => {
    const folded = file([5, 6, 7, 8]);
    expect(stopFromLine(at(6), 4, 1, folded)).toBe(-1);
    expect(stopFromLine(at(8), 4, 1, folded)).toBe(0);
    expect(stopFromLine(at(8), 9, -1, folded)).toBe(0);
  });
});

describe('stepFromStop: an arrow from a bubble', () => {
  it('goes to the next bubble of its stack, either way', () => {
    const stops = at(4, 4);
    expect(stepFromStop(stops, 0, 1, 4, file())).toEqual({ to: 'stop', index: 1 });
    expect(stepFromStop(stops, 1, -1, 4, file())).toEqual({ to: 'stop', index: 0 });
  });

  it('leaves a stack going down for the line below it, past the cursor above it', () => {
    expect(stepFromStop(at(4, 4), 1, 1, 4, file())).toEqual({ to: 'line', line: 5, how: 'step' });
  });

  it('leaves going up for the line above it, past the cursor below it', () => {
    expect(stepFromStop(at(4), 0, -1, 5, file())).toEqual({ to: 'line', line: 4, how: 'step' });
  });

  it('goes back to the cursor where it is the line that way', () => {
    expect(stepFromStop(at(4), 0, -1, 4, file())).toEqual({ to: 'line', line: 4, how: 'stay' });
    expect(stepFromStop(at(4), 0, 1, 5, file())).toEqual({ to: 'line', line: 5, how: 'stay' });
  });

  it('places the cursor on the line that way when it is on neither side of the bubble', () => {
    expect(stepFromStop(at(4), 0, 1, 15, file())).toEqual({ to: 'line', line: 5, how: 'place' });
    expect(stepFromStop(at(4), 0, -1, 1, file())).toEqual({ to: 'line', line: 4, how: 'place' });
  });

  it('goes up from under a fold to the fold, the line drawn above the bubble', () => {
    const folded = file([5, 6, 7, 8]);
    expect(stepFromStop(at(8), 0, -1, 9, folded)).toEqual({ to: 'line', line: 4, how: 'step' });
    expect(stepFromStop(at(8), 0, 1, 4, folded)).toEqual({ to: 'line', line: 9, how: 'step' });
  });

  it('stays on a bubble with no line that way', () => {
    expect(stepFromStop(at(0), 0, -1, 1, file())).toBeNull();
    expect(stepFromStop(at(20), 0, 1, 20, file())).toBeNull();
  });
});
