import { describe, expect, it } from 'vitest';
import { EXPANDED_PROJECTS } from '../expandedProjects';

describe('EXPANDED_PROJECTS', () => {
  it('round-trips', () => {
    const ids = new Set(['a', 'b']);
    expect(EXPANDED_PROJECTS.decode(EXPANDED_PROJECTS.encode(ids))).toEqual(ids);
  });

  it('a bad stored value falls back', () => {
    expect(EXPANDED_PROJECTS.decode(null)).toEqual(new Set());
    expect(EXPANDED_PROJECTS.decode('{not json')).toEqual(new Set());
    expect(EXPANDED_PROJECTS.decode('{"a":1}')).toEqual(new Set());
    expect(EXPANDED_PROJECTS.decode('["a",2,null]')).toEqual(new Set(['a']));
  });
});
