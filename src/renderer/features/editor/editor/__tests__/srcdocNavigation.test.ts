import { describe, expect, it } from 'vitest';
import {
  HELD_LIMIT_MS,
  mountedWith,
  srcdocNavigation,
  stalled,
  type SrcdocEvent,
} from '../srcdocNavigation';

const run = (doc: string, events: SrcdocEvent[]) =>
  events.reduce(srcdocNavigation, mountedWith(doc));
const want = (doc: string, at = 0): SrcdocEvent => ({ type: 'want', doc, at });
const loaded: SrcdocEvent = { type: 'loaded' };

describe('srcdocNavigation', () => {
  it('holds a document wanted while the frame loads its first, then gives it on load', () => {
    const held = run('empty', [want('text')]);
    expect(held).toMatchObject({ given: 'empty', loading: true });

    expect(srcdocNavigation(held, loaded)).toMatchObject({
      given: 'text',
      latest: 'text',
      loading: true,
      frame: 0,
    });
  });

  it('gives only the newest of the documents wanted while it loads', () => {
    expect(run('a', [want('b'), want('c'), loaded])).toMatchObject({ given: 'c', loading: true });
  });

  it('gives a document at once when the frame has loaded', () => {
    expect(run('a', [loaded, want('b')])).toMatchObject({ given: 'b', loading: true });
  });

  it('rests once the frame has loaded the newest document', () => {
    expect(run('a', [loaded])).toMatchObject({ given: 'a', loading: false, heldSince: null });
  });

  it('gives nothing for the document it already has', () => {
    const idle = run('a', [loaded]);
    expect(srcdocNavigation(idle, want('a'))).toBe(idle);
  });

  it('gives nothing when a wanted document goes back to the one loading', () => {
    expect(run('a', [want('b'), want('a'), loaded])).toMatchObject({
      given: 'a',
      loading: false,
    });
  });

  it('makes a new frame with the held document once a load has not come in time', () => {
    const held = run('a', [want('b', 1000), want('c', 3000)]);
    expect(stalled(held, 1000 + HELD_LIMIT_MS - 1)).toBe(false);
    expect(stalled(held, 1000 + HELD_LIMIT_MS)).toBe(true);

    expect(srcdocNavigation(held, { type: 'stalled' })).toMatchObject({
      given: 'c',
      loading: true,
      heldSince: null,
      frame: 1,
    });
  });

  it('never stalls with nothing held', () => {
    const loading = mountedWith('a');
    expect(stalled(loading, Number.MAX_SAFE_INTEGER)).toBe(false);
    expect(srcdocNavigation(loading, { type: 'stalled' })).toBe(loading);
  });
});
