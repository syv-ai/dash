import { describe, expect, it } from 'vitest';
import { FOLDED_MAIN_TASKS, OPEN_PROJECTS } from '../folds';

it('keeps the folded main tasks apart from the open projects', () => {
  expect(FOLDED_MAIN_TASKS.name).not.toBe(OPEN_PROJECTS.name);
  expect(FOLDED_MAIN_TASKS.decode(FOLDED_MAIN_TASKS.encode(new Set(['t'])))).toEqual(
    new Set(['t']),
  );
});

describe('OPEN_PROJECTS', () => {
  it('round-trips', () => {
    const ids = new Set(['a', 'b']);
    expect(OPEN_PROJECTS.decode(OPEN_PROJECTS.encode(ids))).toEqual(ids);
  });

  it('a bad stored value falls back', () => {
    expect(OPEN_PROJECTS.decode(null)).toEqual(new Set());
    expect(OPEN_PROJECTS.decode('{not json')).toEqual(new Set());
    expect(OPEN_PROJECTS.decode('{"a":1}')).toEqual(new Set());
    expect(OPEN_PROJECTS.decode('["a",2,null]')).toEqual(new Set(['a']));
  });
});
