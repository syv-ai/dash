import { expect, it } from 'vitest';
import { differing } from '../differing.mjs';

const NAMES = ['plan', 'plan-posing', 'write', 'lists'];
const ALL = NAMES.map((name) => `recorded ${name}`).join('\n');

it('names each scenario once whose recording changed, whatever kind of file did', () => {
  const files = ['a/plan-posing.open.screen.txt', 'a/plan-posing.open.frame.txt', 'a/settings.txt'];
  expect(differing(files, ALL, NAMES)).toEqual(['plan-posing', 'lists']);
  expect(differing([], ALL, NAMES)).toEqual([]);
});

it('names one that failed or was never got to, though none of its files changed', () => {
  const log = 'recorded plan\nrecorded plan-posing\nfailed write: Never saw it\n';
  expect(differing([], log, NAMES)).toEqual(['write', 'lists']);
});
