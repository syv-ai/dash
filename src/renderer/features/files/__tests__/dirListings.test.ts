import { describe, expect, it, vi } from 'vitest';
import type { DirEntry } from '@shared/types';
import { createDirListings } from '../dirListings';
import type { Listing } from '../model';

/*
 * A tree's lazy folders (ignored, or symlinks), read when they open: per
 * folder of the tree's cwd, once per disk version, and never another cwd's.
 */

function later() {
  let resolve!: (v: Listing) => void;
  const promise = new Promise<Listing>((r) => (resolve = r));
  return { promise, resolve };
}

const entries = (...names: string[]): Listing =>
  names.map((name) => ({ name, isDir: false }) as unknown as DirEntry);

const settle = () => new Promise((r) => setTimeout(r, 0));

describe('dirListings', () => {
  it('a listing from the previous cwd is dropped', async () => {
    const old = later();
    const read = vi.fn((cwd: string) =>
      cwd === '/a' ? old.promise : Promise.resolve(entries('b.txt')),
    );
    const dirs = createDirListings(read);
    dirs.request('/a', 0, ['lib']);
    dirs.request('/b', 0, ['lib']);
    await settle();
    old.resolve(entries('a.txt'));
    await settle();
    expect(dirs.get('/b').get('lib')).toEqual(entries('b.txt'));
    expect(dirs.get('/a').size).toBe(0);
  });

  it('a folder is read once per cwd and version', async () => {
    const read = vi.fn(() => Promise.resolve(entries('x')));
    const dirs = createDirListings(read);
    dirs.request('/a', 0, ['lib']);
    dirs.request('/a', 0, ['lib', 'vendor']);
    await settle();
    dirs.request('/a', 0, ['lib', 'vendor']);
    expect(read.mock.calls).toEqual([
      ['/a', 'lib'],
      ['/a', 'vendor'],
    ]);
  });

  it('a new version reads the open folders again, showing the old listing until then', async () => {
    const next = later();
    const read = vi
      .fn<(cwd: string, dir: string) => Promise<Listing>>()
      .mockResolvedValueOnce(entries('old'))
      .mockReturnValueOnce(next.promise);
    const dirs = createDirListings(read);
    dirs.request('/a', 0, ['lib']);
    await settle();
    dirs.request('/a', 1, ['lib']);
    expect(dirs.get('/a').get('lib')).toEqual(entries('old'));
    next.resolve(entries('new'));
    await settle();
    expect(dirs.get('/a').get('lib')).toEqual(entries('new'));
  });

  it('an older version’s answer landing last is dropped', async () => {
    const first = later();
    const read = vi
      .fn<(cwd: string, dir: string) => Promise<Listing>>()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(entries('new'));
    const dirs = createDirListings(read);
    dirs.request('/a', 0, ['lib']);
    dirs.request('/a', 1, ['lib']);
    await settle();
    first.resolve(entries('old'));
    await settle();
    expect(dirs.get('/a').get('lib')).toEqual(entries('new'));
  });

  it('tells its subscribers when a listing lands, and get keeps its identity until then', async () => {
    const dirs = createDirListings(() => Promise.resolve(entries('x')));
    const seen = vi.fn();
    const off = dirs.subscribe(seen);
    const before = dirs.get('/a');
    expect(dirs.get('/a')).toBe(before);
    dirs.request('/a', 0, ['lib']);
    await settle();
    expect(seen).toHaveBeenCalledTimes(1);
    off();
  });
});
