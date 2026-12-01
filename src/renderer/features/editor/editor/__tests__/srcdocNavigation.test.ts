import { describe, expect, it } from 'vitest';
import { mountedWith, srcdocNavigation, type SrcdocEvent } from '../srcdocNavigation';

const run = (doc: string, events: SrcdocEvent[]) =>
  events.reduce(srcdocNavigation, mountedWith(doc));

describe('srcdocNavigation', () => {
  it('holds a document wanted while the frame loads its first, then gives it on load', () => {
    const held = run('empty', [{ type: 'want', doc: 'text' }]);
    expect(held.given).toBe('empty');

    const after = srcdocNavigation(held, { type: 'loaded' });
    expect(after).toEqual({ given: 'text', latest: 'text', loading: true });
  });

  it('gives only the newest of the documents wanted while it loads', () => {
    const state = run('a', [
      { type: 'want', doc: 'b' },
      { type: 'want', doc: 'c' },
      { type: 'loaded' },
    ]);
    expect(state).toEqual({ given: 'c', latest: 'c', loading: true });
  });

  it('gives a document at once when the frame has loaded', () => {
    const state = run('a', [{ type: 'loaded' }, { type: 'want', doc: 'b' }]);
    expect(state).toEqual({ given: 'b', latest: 'b', loading: true });
  });

  it('rests once the frame has loaded the newest document', () => {
    expect(run('a', [{ type: 'loaded' }])).toEqual({ given: 'a', latest: 'a', loading: false });
  });

  it('gives nothing for the document it already has', () => {
    const idle = run('a', [{ type: 'loaded' }]);
    expect(srcdocNavigation(idle, { type: 'want', doc: 'a' })).toBe(idle);
  });

  it('gives nothing when a wanted document goes back to the one loading', () => {
    const state = run('a', [
      { type: 'want', doc: 'b' },
      { type: 'want', doc: 'a' },
      { type: 'loaded' },
    ]);
    expect(state).toEqual({ given: 'a', latest: 'a', loading: false });
  });
});
