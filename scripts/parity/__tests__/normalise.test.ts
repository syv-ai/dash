import { expect, it } from 'vitest';
import { normalise } from '../normalise.mjs';

const written = (line: string) => normalise([line], [])[0];

it("writes the age and size of /resume's sessions the same", () => {
  const row = written('1. parity session — 1 second ago · bg · main · 175KB');
  expect(written('1. parity session — 11 seconds ago · bg · main · 173.1KB')).toBe(row);

  const placed = written('1. parity session — 4 seconds ago · bg · main · 173.1KB · /fixture');
  expect(placed).toBe(`${row} · /fixture`);
});

it('keeps what else changes in that row', () => {
  const row = written('1. parity session — 4 seconds ago · bg · main · 173.1KB');
  for (const changed of [
    '1. parity session — active 4 seconds ago · bg · main · 173.1KB',
    '1. parity session — 4 seconds old · bg · main · 173.1KB',
    '1. parity session — 4 seconds ago · background · main · 173.1KB',
    '1. parity session — 4 seconds ago · bg · main · 173.1KB used',
    '2. parity session — 4 seconds ago · bg · main · 173.1KB',
  ])
    expect(written(changed)).not.toBe(row);
});

it('keeps an age or a size anywhere else', () => {
  for (const line of ['Saved 4 seconds ago', 'Read 173.1KB', '1. notes.md — 173.1KB'])
    expect(written(line)).toBe(line);
});
