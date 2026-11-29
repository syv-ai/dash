import { describe, expect, it, vi } from 'vitest';
import type { DirEntry } from '@shared/types';
import { createDirListings, KEPT_CWDS, openFolderReads, type DirListings } from '../dirListings';
import type { Listing } from '../model';

/*
 * A tree's lazy folders (ignored, or symlinks), read when they open: per
 * folder of each cwd, once per disk version, held per cwd (D103) so one
 * checkout's reads never wipe another's.
 */

function later() {
  let resolve!: (v: Listing) => void;
  const promise = new Promise<Listing>((r) => (resolve = r));
  return { promise, resolve };
}

const entries = (...names: string[]): Listing =>
  names.map((name) => ({ name, isDir: false }) as unknown as DirEntry);

/** A macrotask: a released watch key stops after one. */
const settle = () => new Promise((r) => setTimeout(r, 0));

const open = (dirs: DirListings, cwd: string, dirPaths: string[], version = 0) =>
  openFolderReads.acquire({ dirs, cwd, version, dirPaths });

describe('dirListings', () => {
  it('a switch to another cwd and back within a macrotask keeps the first one’s folders', async () => {
    const read = vi.fn((cwd: string) => Promise.resolve(entries(cwd)));
    const dirs = createDirListings(read);
    const a = open(dirs, '/a', ['lib']);
    await settle();
    a();
    const b = open(dirs, '/b', ['lib']);
    b();
    const back = open(dirs, '/a', ['lib']);
    await settle();
    expect(dirs.get('/a').get('lib')).toEqual(entries('/a'));
    expect(dirs.get('/b').get('lib')).toEqual(entries('/b'));
    back();
  });

  it('a read for a cwd the tree has left still lands there', async () => {
    const old = later();
    const read = vi.fn((cwd: string) =>
      cwd === '/a' ? old.promise : Promise.resolve(entries('b.txt')),
    );
    const dirs = createDirListings(read);
    open(dirs, '/a', ['lib'])();
    const b = open(dirs, '/b', ['lib']);
    await settle();
    old.resolve(entries('a.txt'));
    await settle();
    expect(dirs.get('/b').get('lib')).toEqual(entries('b.txt'));
    expect(dirs.get('/a').get('lib')).toEqual(entries('a.txt'));
    b();
  });

  it('a cwd held again after it was let go reads its folders again, showing them until then', async () => {
    const next = later();
    const read = vi
      .fn<(cwd: string, dir: string) => Promise<Listing>>()
      .mockResolvedValueOnce(entries('old'))
      .mockReturnValueOnce(next.promise);
    const dirs = createDirListings(read);
    open(dirs, '/a', ['lib'])();
    await settle();
    const back = open(dirs, '/a', ['lib']);
    expect(read).toHaveBeenCalledTimes(2);
    expect(dirs.get('/a').get('lib')).toEqual(entries('old'));
    next.resolve(entries('new'));
    await settle();
    expect(dirs.get('/a').get('lib')).toEqual(entries('new'));
    back();
  });

  it('opening a folder reads only it; closing and opening it again reads nothing', async () => {
    const read = vi.fn(() => Promise.resolve(entries('x')));
    const dirs = createDirListings(read);
    const one = open(dirs, '/a', ['lib']);
    const two = open(dirs, '/a', ['lib', 'vendor']);
    one();
    await settle();
    const closed = open(dirs, '/a', ['lib']);
    two();
    await settle();
    const reopened = open(dirs, '/a', ['lib', 'vendor']);
    closed();
    expect(read.mock.calls).toEqual([
      ['/a', 'lib'],
      ['/a', 'vendor'],
    ]);
    reopened();
  });

  it('a new version reads the open folders again, showing the old listing until then', async () => {
    const next = later();
    const read = vi
      .fn<(cwd: string, dir: string) => Promise<Listing>>()
      .mockResolvedValueOnce(entries('old'))
      .mockReturnValueOnce(next.promise);
    const dirs = createDirListings(read);
    const v0 = open(dirs, '/a', ['lib']);
    await settle();
    const v1 = open(dirs, '/a', ['lib'], 1);
    v0();
    expect(dirs.get('/a').get('lib')).toEqual(entries('old'));
    next.resolve(entries('new'));
    await settle();
    expect(dirs.get('/a').get('lib')).toEqual(entries('new'));
    v1();
  });

  it('an older version’s answer landing last is dropped', async () => {
    const first = later();
    const read = vi
      .fn<(cwd: string, dir: string) => Promise<Listing>>()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(entries('new'));
    const dirs = createDirListings(read);
    const v0 = open(dirs, '/a', ['lib']);
    const v1 = open(dirs, '/a', ['lib'], 1);
    v0();
    await settle();
    first.resolve(entries('old'));
    await settle();
    expect(dirs.get('/a').get('lib')).toEqual(entries('new'));
    v1();
  });

  it(`keeps ${KEPT_CWDS} cwds nobody holds, dropping the least recently held`, async () => {
    const dirs = createDirListings((cwd) => Promise.resolve(entries(cwd)));
    for (let i = 0; i <= KEPT_CWDS; i++) open(dirs, `/${i}`, ['lib'])();
    await settle();
    expect(dirs.get('/0').size).toBe(0);
    for (let i = 1; i <= KEPT_CWDS; i++) expect(dirs.get(`/${i}`).size).toBe(1);
  });

  it('the tree watch is ref-counted', async () => {
    const read = vi.fn((cwd: string) => Promise.resolve(entries(cwd)));
    const dirs = createDirListings(read);
    const churn = async () => {
      for (let i = 0; i <= KEPT_CWDS; i++) open(dirs, `/other${i}`, ['lib'])();
      await settle();
    };
    const first = open(dirs, '/a', ['lib']);
    const second = open(dirs, '/a', ['lib']);
    expect(read).toHaveBeenCalledTimes(1);

    // One holder left: the cwd is held, so no churn drops it.
    first();
    await settle();
    await churn();
    expect(dirs.get('/a').get('lib')).toEqual(entries('/a'));

    // The last one gone: it stops, and the cwd is one more idle checkout.
    second();
    await settle();
    await churn();
    expect(dirs.get('/a').size).toBe(0);
  });

  it('tells its subscribers when a listing lands, and get keeps its identity until then', async () => {
    const dirs = createDirListings(() => Promise.resolve(entries('x')));
    const seen = vi.fn();
    const off = dirs.subscribe(seen);
    const before = dirs.get('/a');
    expect(dirs.get('/a')).toBe(before);
    const held = open(dirs, '/a', ['lib']);
    await settle();
    expect(seen).toHaveBeenCalledTimes(1);
    held();
    off();
  });
});
