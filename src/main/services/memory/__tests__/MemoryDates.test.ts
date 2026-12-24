import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import Database from 'better-sqlite3';
import { runMigrations } from '@main/db';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
import { MemoryDates } from '../MemoryDates';
import { createMemoryDatesRepo } from '../memoryDatesRepo';

const LONG_AGO = 1_600_000_000_000;
const LATER = LONG_AGO + 86_400_000;

let db: Database.Database;
let tmp: string;
let dir: string;
let dates: MemoryDates;

/** Dash as it starts: nothing held but what the database kept. */
const start = () => {
  dates?.dispose();
  dates = new MemoryDates(() => createMemoryDatesRepo(db));
};

const write = (file: string, at: number, folder = dir) => {
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, file), String(at));
  fs.utimesSync(path.join(folder, file), at / 1000, at / 1000);
};
const remove = (file: string) => fs.unlinkSync(path.join(dir, file));
const look = (folder = dir) => Object.fromEntries(dates.record('p', folder));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-memdates-'));
  dir = path.join(tmp, 'claude', 'projects', 'p', 'memory');
  fs.mkdirSync(path.join(tmp, 'claude', 'projects'), { recursive: true });
  db = new Database(':memory:');
  runMigrations({ hasGit: () => false }, db);
  db.prepare(`INSERT INTO projects (id, name, path) VALUES ('p', 'p', '/p')`).run();
  start();
});

afterEach(async () => {
  dates.dispose();
  vi.useRealTimers();
  vi.restoreAllMocks();
  db.close();
  await removeDir(tmp);
});

describe('when a memory was added', () => {
  it('is not known for those there at the first look, also after a restart', () => {
    write('old.md', LONG_AGO);
    expect(look()).toEqual({ 'old.md': null });
    write('old.md', LATER);
    start();
    expect(look()).toEqual({ 'old.md': null });
  });

  it("is a project's first memory's own time, where the folder came with it", () => {
    expect(look()).toEqual({});
    write('first.md', LATER);
    expect(look()).toEqual({ 'first.md': LATER });
  });

  it('is when its file was written, for one that came while Dash was closed', () => {
    look();
    write('new.md', LONG_AGO);
    start();
    expect(look()).toEqual({ 'new.md': LONG_AGO });
  });

  it('stays as it was through an edit, also one seen while its file is being replaced', () => {
    look();
    write('a.md', LONG_AGO);
    look();
    remove('a.md');
    look();
    write('a.md', LATER);
    vi.runAllTimers();
    expect(look()).toEqual({ 'a.md': LONG_AGO });
  });

  it('goes with a deleted memory, so the same name written again is a new one', () => {
    write('old.md', LONG_AGO);
    look();
    remove('old.md');
    look();
    vi.runAllTimers();
    expect(look()).toEqual({});
    write('old.md', LATER);
    expect(look()).toEqual({ 'old.md': LATER });
  });

  it('is kept while the folder cannot be read', () => {
    look();
    write('a.md', LONG_AGO);
    look();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fs.renameSync(dir, `${dir}-aside`);
    fs.writeFileSync(dir, 'a file where the folder should be');
    expect(look()).toEqual({ 'a.md': LONG_AGO });
    vi.runAllTimers();
    fs.unlinkSync(dir);
    fs.renameSync(`${dir}-aside`, dir);
    expect(look()).toEqual({ 'a.md': LONG_AGO });
  });

  /** Claude's config folder on a drive that is unmounted, and mounted again. */
  const unmount = () => fs.renameSync(path.join(tmp, 'claude'), path.join(tmp, 'away'));
  const mount = () => fs.renameSync(path.join(tmp, 'away'), path.join(tmp, 'claude'));

  it("is kept while Claude's whole folder is away", () => {
    write('old.md', LONG_AGO);
    look();
    write('new.md', LATER);
    look();
    unmount();
    expect(look()).toEqual({ 'old.md': null, 'new.md': LATER });
    vi.runAllTimers();
    mount();
    expect(look()).toEqual({ 'old.md': null, 'new.md': LATER });
  });

  it('is kept while the memory folder alone is away', () => {
    write('old.md', LONG_AGO);
    look();
    write('new.md', LATER);
    look();
    fs.renameSync(dir, `${dir}-aside`);
    expect(look()).toEqual({ 'old.md': null, 'new.md': LATER });
    vi.runAllTimers();
    fs.renameSync(`${dir}-aside`, dir);
    expect(look()).toEqual({ 'old.md': null, 'new.md': LATER });
  });

  it("is not guessed for a folder that was away with Claude's at the first look", () => {
    write('old.md', LONG_AGO);
    unmount();
    expect(look()).toEqual({});
    mount();
    expect(look()).toEqual({ 'old.md': null });
  });

  it('stays unknown for a memory that is renamed', () => {
    write('old.md', LONG_AGO);
    look();
    fs.renameSync(path.join(dir, 'old.md'), path.join(dir, 'renamed.md'));
    look();
    vi.runAllTimers();
    expect(look()).toEqual({ 'renamed.md': null });
  });

  it('is what is held, with the failure logged, when the database cannot be written', () => {
    look();
    write('a.md', LONG_AGO);
    look();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    db.pragma('query_only = ON');
    write('b.md', LATER);
    remove('a.md');
    expect(look()).toEqual({ 'a.md': LONG_AGO });
    expect(error).toHaveBeenCalledOnce();
    db.pragma('query_only = OFF');
    expect(look()).toMatchObject({ 'b.md': LATER });
    // The check on what is gone, too.
    db.pragma('query_only = ON');
    expect(() => vi.runAllTimers()).not.toThrow();
    expect(error).toHaveBeenCalledTimes(2);
  });

  it('is held per folder, for a project whose memory folder changes and changes back', () => {
    look();
    write('a.md', LONG_AGO);
    look();
    const other = path.join(tmp, 'other');
    write('b.md', LATER, other);
    expect(look(other)).toEqual({ 'b.md': null });
    expect(look()).toEqual({ 'a.md': LONG_AGO });
  });

  it('goes with its project, and is not kept for one that is gone', () => {
    const rows = () => db.prepare(`SELECT count(*) AS n FROM memory_dates`).get();
    look();
    expect(rows()).toEqual({ n: 1 });
    db.prepare(`DELETE FROM projects WHERE id = 'p'`).run();
    expect(rows()).toEqual({ n: 0 });
    look();
    expect(rows()).toEqual({ n: 0 });
  });
});
