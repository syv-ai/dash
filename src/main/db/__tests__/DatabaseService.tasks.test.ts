import { describe, it, expect, vi, beforeEach } from 'vitest';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import * as schema from '../schema';

let raw: Database.Database;
let db: ReturnType<typeof drizzle<typeof schema>>;
vi.mock('../client', () => ({ getDb: () => db, getRawDb: () => raw, initDb: () => db }));

import { runMigrations } from '../migrate';
import { DatabaseService } from '../DatabaseService';
import { FolderOccupiedError } from '../FolderOccupiedError';

beforeEach(() => {
  raw = new Database(':memory:');
  db = drizzle(raw, { schema });
  runMigrations({ hasGit: () => false });
  raw.prepare(`INSERT INTO projects (id, name, path) VALUES ('p1', 'p', '/repo')`).run();
});

const base = { projectId: 'p1', branch: 'b', path: '/repo/wt' };

describe('DatabaseService tasks: Dash access and parent task', () => {
  it('defaults to no Dash access and no parent', () => {
    const t = DatabaseService.saveTask({ ...base, name: 'a' });
    expect(t.dashAccess).toBe(false);
    expect(t.parentTaskId).toBeNull();
  });

  it('writes both on insert, and a rename keeps them', () => {
    const parent = DatabaseService.saveTask({ ...base, name: 'parent', path: '/repo/p' });
    const t = DatabaseService.saveTask({
      ...base,
      name: 'child',
      dashAccess: true,
      parentTaskId: parent.id,
    });
    expect(t.dashAccess).toBe(true);
    expect(t.parentTaskId).toBe(parent.id);

    DatabaseService.updateTask(t.id, { name: 'renamed' });
    expect(DatabaseService.getTask(t.id)).toMatchObject({
      name: 'renamed',
      dashAccess: true,
      parentTaskId: parent.id,
    });
  });

  it('flips Dash access alone', () => {
    const t = DatabaseService.saveTask({ ...base, name: 'a', contextPrompt: 'ctx' });
    DatabaseService.updateTask(t.id, { dashAccess: true });
    expect(DatabaseService.getTask(t.id)).toMatchObject({ dashAccess: true, contextPrompt: 'ctx' });
    DatabaseService.updateTask(t.id, { dashAccess: false });
    expect(DatabaseService.getTask(t.id)?.dashAccess).toBe(false);
  });

  it('flips the favourite alone, without bumping updatedAt; a rename keeps it', () => {
    const t = DatabaseService.saveTask({ ...base, name: 'a', contextPrompt: 'ctx' });
    expect(t.favorite).toBe(false);
    DatabaseService.updateTask(t.id, { favorite: true });
    expect(DatabaseService.getTask(t.id)).toMatchObject({
      favorite: true,
      contextPrompt: 'ctx',
      updatedAt: t.updatedAt,
    });
    DatabaseService.updateTask(t.id, { name: 'renamed' });
    expect(DatabaseService.getTask(t.id)?.favorite).toBe(true);
    DatabaseService.updateTask(t.id, { favorite: false });
    expect(DatabaseService.getTask(t.id)?.favorite).toBe(false);
  });
});

describe('DatabaseService tasks: updateTask', () => {
  const flags = (id: string) => {
    const t = DatabaseService.getTask(id)!;
    return {
      favorite: t.favorite,
      protected: t.protected,
      dashAccess: t.dashAccess,
      effort: t.effort,
    };
  };

  it('applies every key the patch gives', () => {
    const t = DatabaseService.saveTask({ ...base, name: 'a' });
    DatabaseService.updateTask(t.id, {
      favorite: true,
      protected: true,
      dashAccess: true,
      launchOptions: { effort: 'high' },
    });
    expect(flags(t.id)).toEqual({
      favorite: true,
      protected: true,
      dashAccess: true,
      effort: 'high',
    });
  });

  it('renames and changes the mode and model, leaving the branch, folder and linked items', () => {
    const linkedItems = [{ provider: 'github' as const, id: 7, title: 'Bug', url: 'u' }];
    const t = DatabaseService.saveTask({ ...base, name: 'a', linkedItems });
    DatabaseService.updateTask(t.id, {
      name: 'renamed',
      permissionMode: 'acceptEdits',
      model: 'opus',
    });
    expect(DatabaseService.getTask(t.id)).toMatchObject({
      name: 'renamed',
      permissionMode: 'acceptEdits',
      model: 'opus',
      branch: base.branch,
      path: base.path,
      linkedItems,
    });
  });

  it('writes nothing when a setter throws mid-patch', () => {
    const t = DatabaseService.saveTask({ ...base, name: 'a' });
    const before = flags(t.id);
    // Launch options go last; keeping a var with nothing saved refuses.
    expect(() =>
      DatabaseService.updateTask(t.id, {
        favorite: true,
        protected: true,
        dashAccess: true,
        launchOptions: { env: { X: null } },
      }),
    ).toThrow('X has no saved value to keep.');
    expect(flags(t.id)).toEqual(before);
  });
});

describe('DatabaseService tasks: the folder rule', () => {
  const inPlace = { projectId: 'p1', path: '/repo', useWorktree: false };

  it('lets branchless tasks share a plain folder', () => {
    DatabaseService.saveTask({ ...inPlace, name: 'a', branch: '' });
    const b = DatabaseService.saveTask({ ...inPlace, name: 'b', branch: '' });
    expect(DatabaseService.findFolderOccupant('p1', '/repo', '')).toBeNull();
    DatabaseService.archiveTask(b.id);
    expect(() => DatabaseService.restoreTask(b.id)).not.toThrow();
    expect(DatabaseService.getTasksByPath('/repo')).toHaveLength(2);
  });

  it('gives a task on a branch the folder to itself, either way round', () => {
    const plain = DatabaseService.saveTask({ ...inPlace, name: 'plain', branch: '' });
    expect(() => DatabaseService.saveTask({ ...inPlace, name: 'co', branch: 'main' })).toThrow(
      FolderOccupiedError,
    );
    DatabaseService.archiveTask(plain.id);
    const co = DatabaseService.saveTask({ ...inPlace, name: 'co', branch: 'main' });
    expect(DatabaseService.findFolderOccupant('p1', '/repo', '')).toEqual({
      id: co.id,
      name: 'co',
    });
    expect(() => DatabaseService.restoreTask(plain.id)).toThrow(/"co"/);
  });
});

describe('DatabaseService tasks: sessions', () => {
  const inPlace = { projectId: 'p1', path: '/repo', useWorktree: false, branch: '' };

  it("keeps every session a task ran, its current one and the hooks', once each", () => {
    const a = DatabaseService.saveTask({ ...inPlace, name: 'a' });
    DatabaseService.setTaskSession(a.id, { jobId: 'j1', sessionId: 's1' });
    DatabaseService.noteTaskSession(a.id, 's2');
    DatabaseService.noteTaskSession(a.id, 's2');
    DatabaseService.setTaskSession(a.id, { jobId: null, sessionId: null });
    expect(
      DatabaseService.getTaskSessions(a.id)
        .map((s) => s.sessionId)
        .sort(),
    ).toEqual(['s1', 's2']);
  });

  it("records where a session's transcript is, follows it when it moves, and keeps it when unnamed", () => {
    const a = DatabaseService.saveTask({ ...inPlace, name: 'a' });
    DatabaseService.noteTaskSession(a.id, 's1');
    expect(DatabaseService.getTaskSessions(a.id)).toEqual([
      { sessionId: 's1', transcriptPath: null },
    ]);
    DatabaseService.noteTaskSession(a.id, 's1', '/c/projects/-repo/s1.jsonl');
    DatabaseService.noteTaskSession(a.id, 's1', '/c/projects/-repo-wt/s1.jsonl');
    DatabaseService.noteTaskSession(a.id, 's1');
    expect(DatabaseService.getTaskSessions(a.id)).toEqual([
      { sessionId: 's1', transcriptPath: '/c/projects/-repo-wt/s1.jsonl' },
    ]);
  });

  it('tells a folder other tasks share, archived ones included, from a task of its own', () => {
    const a = DatabaseService.saveTask({ ...inPlace, name: 'a' });
    const wt = DatabaseService.saveTask({ ...base, name: 'wt' });
    expect(DatabaseService.sharesTranscriptDir(a)).toBe(false);
    const b = DatabaseService.saveTask({ ...inPlace, name: 'b' });
    DatabaseService.archiveTask(b.id);
    expect(DatabaseService.sharesTranscriptDir(a)).toBe(true);
    expect(DatabaseService.sharesTranscriptDir(wt)).toBe(false);
  });
});
