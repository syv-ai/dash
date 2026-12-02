import { describe, expect, it } from 'vitest';
import { OPEN_PROJECTS } from '../openProjects';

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
