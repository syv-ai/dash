import { expect, it } from 'vitest';
import { stallMeter } from '../pageGuardBeat';

/** The look, counted from 1, at which `beats` (one count per look) is a stall; null when none is. */
function stalledAt(beats: number[]): number | null {
  const isStalled = stallMeter();
  const at = beats.findIndex((count) => isStalled(count));
  return at < 0 ? null : at + 1;
}
const looks = (count: number, beatsAt: (look: number) => number) =>
  Array.from({ length: count }, (_, i) => beatsAt(i + 1));

it('is a stall after a second and a half without a beat', () => {
  expect(stalledAt([1, 2, 3, ...looks(30, () => 3)])).toBe(18);
});

it('is none while main beats, on time, late every other look, or in bursts after a slow second', () => {
  expect(stalledAt(looks(1_000, (look) => look))).toBeNull();
  expect(stalledAt(looks(1_000, (look) => Math.floor(look / 2)))).toBeNull();
  expect(stalledAt(looks(1_000, (look) => (look % 25 < 10 ? Math.floor(look / 25) : look)))).toBe(
    null,
  );
});

it('is one when only a beat now and then gets through', () => {
  expect(stalledAt(looks(100, (look) => Math.floor(look / 8)))).toBeLessThan(40);
});

it('starts over once told', () => {
  const isStalled = stallMeter();
  const told = looks(45, () => 0).filter((beats) => isStalled(beats));
  expect(told).toHaveLength(3);
});
