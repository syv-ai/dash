import { describe, it, expect, beforeEach, vi } from 'vitest';
import Database from 'better-sqlite3';
import { DatabaseService } from '../DatabaseService';
import { FolderOccupiedError } from '../FolderOccupiedError';

let raw: Database.Database;
let database: DatabaseService;

beforeEach(() => {
  raw = new Database(':memory:');
  database = new DatabaseService({ open: () => raw });
  database.initialize({
    hasGit: () => false,
    watches: { syncMemoryWatches: () => {}, syncGitPresenceWatches: () => {} },
  });
  raw.prepare(`INSERT INTO projects (id, name, path) VALUES ('p1', 'p', '/repo')`).run();
});

/** A read that saw all of `sessionId`, and no other session. */
const wholeRead = (sessionId: string, totalTokens: number, totalCostUsd: number) =>
  new Map([[sessionId, { totalTokens, totalCostUsd, whole: true }]]);

const base = { projectId: 'p1', branch: 'b', path: '/repo/wt' };

describe("DatabaseService tasks: a task's pending prompt", () => {
  it('is kept in the file until a session is recorded as having taken it', () => {
    const t = database.saveTask({ ...base, name: 'a' });
    expect(database.getPendingPrompt(t.id)).toBeNull();
    database.setPendingPrompt(t.id, 'Go.');

    const reopened = new DatabaseService({ open: () => new Database(raw.serialize()) });
    reopened.initialize({
      hasGit: () => false,
      watches: { syncMemoryWatches: () => {}, syncGitPresenceWatches: () => {} },
    });
    expect(reopened.getPendingPrompt(t.id)).toBe('Go.');

    database.setTaskSession(t.id, { jobId: null, sessionId: 's0' });
    expect(database.getPendingPrompt(t.id)).toBe('Go.');
    database.setTaskSession(t.id, { jobId: 'j1', sessionId: 's1', promptSent: true });
    expect(database.getPendingPrompt(t.id)).toBeNull();
    expect(database.getTask(t.id)).toMatchObject({ jobId: 'j1', sessionId: 's1' });
  });

  it('says since when it waits, anew where it comes back from a job', () => {
    const now = vi.spyOn(Date, 'now');
    const t = database.saveTask({ ...base, name: 'a' });
    expect(database.getPendingPromptSince(t.id)).toBeNull();
    now.mockReturnValue(1000);
    database.setPendingPrompt(t.id, 'Go.');
    now.mockReturnValue(2000);
    database.setTaskSession(t.id, { jobId: null, sessionId: 's0' });
    expect(database.getPendingPromptSince(t.id)).toBe(1000);
    database.setTaskSession(t.id, { jobId: 'j1', sessionId: 's1', promptSent: true });
    expect(database.getPendingPromptSince(t.id)).toBeNull();
    database.setTaskSession(t.id, { jobId: null, sessionId: 's1', pendingPrompt: 'Go.' });
    expect(database.getPendingPromptSince(t.id)).toBe(2000);
    now.mockRestore();
  });

  it('shows on the task, archived or not, until it is dropped', () => {
    const t = database.saveTask({ ...base, name: 'a' });
    expect(t.pendingPrompt).toBeNull();
    database.setPendingPrompt(t.id, 'Go.');
    database.archiveTask(t.id);
    expect(database.getTask(t.id)?.pendingPrompt).toBe('Go.');
    database.setPendingPrompt(t.id, null);
    expect(database.getTask(t.id)?.pendingPrompt).toBeNull();
  });
});

describe('DatabaseService tasks: Dash access and parent task', () => {
  it('defaults to no Dash access and no parent', () => {
    const t = database.saveTask({ ...base, name: 'a' });
    expect(t.dashAccess).toBe(false);
    expect(t.parentTaskId).toBeNull();
  });

  it('writes both on insert, and a rename keeps them', () => {
    const parent = database.saveTask({ ...base, name: 'parent', path: '/repo/p' });
    const t = database.saveTask({
      ...base,
      name: 'child',
      dashAccess: true,
      parentTaskId: parent.id,
    });
    expect(t.dashAccess).toBe(true);
    expect(t.parentTaskId).toBe(parent.id);

    database.updateTask(t.id, { name: 'renamed' });
    expect(database.getTask(t.id)).toMatchObject({
      name: 'renamed',
      dashAccess: true,
      parentTaskId: parent.id,
    });
  });

  it('puts a task that gets one under it at the top level, so no main task is under another', () => {
    const main = database.saveTask({ ...base, name: 'main', path: '/repo/m' });
    const t = database.saveTask({ ...base, name: 't', path: '/repo/t', parentTaskId: main.id });
    database.archiveTask(main.id);
    const under = database.saveTask({ ...base, name: 'u', path: '/repo/u', parentTaskId: t.id });
    database.restoreTask(main.id);
    expect(database.getTask(t.id)?.parentTaskId).toBeNull();
    expect(database.getTask(under.id)?.parentTaskId).toBe(t.id);
  });

  it("ends a task's link to its archived main task when another moves under it", () => {
    const main = database.saveTask({ ...base, name: 'main', path: '/repo/m' });
    const t = database.saveTask({ ...base, name: 't', path: '/repo/t', parentTaskId: main.id });
    const other = database.saveTask({ ...base, name: 'o', path: '/repo/o' });
    database.archiveTask(main.id);
    database.updateTask(other.id, { parentTaskId: t.id });
    database.restoreTask(main.id);
    expect(database.getTask(t.id)?.parentTaskId).toBeNull();
    expect(database.getTask(other.id)?.parentTaskId).toBe(t.id);
  });

  it('frees the archived tasks under one that goes under another, but not those of one that moves out', () => {
    const main = database.saveTask({ ...base, name: 'main', path: '/repo/m' });
    const other = database.saveTask({ ...base, name: 'other', path: '/repo/o' });
    const t = database.saveTask({ ...base, name: 't', path: '/repo/t', parentTaskId: main.id });
    database.archiveTask(t.id);
    database.updateTask(main.id, { parentTaskId: null });
    expect(database.getTask(t.id)?.parentTaskId).toBe(main.id);
    database.updateTask(main.id, { parentTaskId: other.id });
    database.restoreTask(t.id);
    expect(database.getTask(t.id)?.parentTaskId).toBeNull();
    expect(database.getTask(main.id)?.parentTaskId).toBe(other.id);
  });

  it('leaves the tasks under a deleted one at the top level, and who created them as it was', () => {
    const main = database.saveTask({ ...base, name: 'main', path: '/repo/m' });
    const t = database.saveTask({
      ...base,
      name: 't',
      path: '/repo/t',
      parentTaskId: main.id,
      createdByTaskId: main.id,
    });
    database.deleteTask(main.id);
    expect(database.getTask(t.id)).toMatchObject({
      parentTaskId: null,
      createdByTaskId: main.id,
    });
  });

  it('flips Dash access alone', () => {
    const t = database.saveTask({ ...base, name: 'a', contextPrompt: 'ctx' });
    database.updateTask(t.id, { dashAccess: true });
    expect(database.getTask(t.id)).toMatchObject({ dashAccess: true, contextPrompt: 'ctx' });
    database.updateTask(t.id, { dashAccess: false });
    expect(database.getTask(t.id)?.dashAccess).toBe(false);
  });

  it('flips the favourite alone, without bumping updatedAt; a rename keeps it', () => {
    const t = database.saveTask({ ...base, name: 'a', contextPrompt: 'ctx' });
    expect(t.favorite).toBe(false);
    database.updateTask(t.id, { favorite: true });
    expect(database.getTask(t.id)).toMatchObject({
      favorite: true,
      contextPrompt: 'ctx',
      updatedAt: t.updatedAt,
    });
    database.updateTask(t.id, { name: 'renamed' });
    expect(database.getTask(t.id)?.favorite).toBe(true);
    database.updateTask(t.id, { favorite: false });
    expect(database.getTask(t.id)?.favorite).toBe(false);
  });
});

describe('DatabaseService tasks: sidebar tabs', () => {
  it("merges a change into the task's own choices per tab, without bumping updatedAt; none inherits all", () => {
    const t = database.saveTask({ ...base, name: 'a' });
    expect(t.sidebarTabs).toEqual({});
    database.updateTask(t.id, { sidebarTabs: { prs: 'hide', history: 'show' } });
    expect(database.getTask(t.id)).toMatchObject({
      sidebarTabs: { prs: 'hide', history: 'show' },
      updatedAt: t.updatedAt,
    });
    database.updateTask(t.id, { sidebarTabs: { agent: 'hide', history: null } });
    expect(database.getTask(t.id)?.sidebarTabs).toEqual({ prs: 'hide', agent: 'hide' });
    database.updateTask(t.id, { sidebarTabs: { prs: null, agent: null } });
    expect(database.getTask(t.id)?.sidebarTabs).toEqual({});
  });
});

describe('DatabaseService tasks: updateTask', () => {
  const flags = (id: string) => {
    const t = database.getTask(id)!;
    return {
      favorite: t.favorite,
      protected: t.protected,
      dashAccess: t.dashAccess,
      effort: t.effort,
    };
  };

  it('applies every key the patch gives', () => {
    const t = database.saveTask({ ...base, name: 'a' });
    database.updateTask(t.id, {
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
    const t = database.saveTask({ ...base, name: 'a', linkedItems });
    database.updateTask(t.id, {
      name: 'renamed',
      permissionMode: 'acceptEdits',
      model: 'opus',
    });
    expect(database.getTask(t.id)).toMatchObject({
      name: 'renamed',
      permissionMode: 'acceptEdits',
      model: 'opus',
      branch: base.branch,
      path: base.path,
      linkedItems,
    });
  });

  it('writes nothing when a setter throws mid-patch', () => {
    const t = database.saveTask({ ...base, name: 'a' });
    const before = flags(t.id);
    // Launch options go last; keeping a var with nothing saved refuses.
    expect(() =>
      database.updateTask(t.id, {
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
    database.saveTask({ ...inPlace, name: 'a', branch: '' });
    const b = database.saveTask({ ...inPlace, name: 'b', branch: '' });
    expect(database.findFolderOccupant('p1', '/repo', '')).toBeNull();
    database.archiveTask(b.id);
    expect(() => database.restoreTask(b.id)).not.toThrow();
    expect(database.getTasksByPath('/repo')).toHaveLength(2);
  });

  it('gives a task on a branch the folder to itself, either way round', () => {
    const plain = database.saveTask({ ...inPlace, name: 'plain', branch: '' });
    expect(() => database.saveTask({ ...inPlace, name: 'co', branch: 'main' })).toThrow(
      FolderOccupiedError,
    );
    database.archiveTask(plain.id);
    const co = database.saveTask({ ...inPlace, name: 'co', branch: 'main' });
    expect(database.findFolderOccupant('p1', '/repo', '')).toEqual({
      id: co.id,
      name: 'co',
    });
    expect(() => database.restoreTask(plain.id)).toThrow(/"co"/);
  });
});

describe('DatabaseService tasks: sessions', () => {
  const inPlace = { projectId: 'p1', path: '/repo', useWorktree: false, branch: '' };

  it("keeps every session a task ran, its current one and the hooks', once each", () => {
    const a = database.saveTask({ ...inPlace, name: 'a' });
    database.setTaskSession(a.id, { jobId: 'j1', sessionId: 's1' });
    database.noteTaskSession(a.id, 's2');
    database.noteTaskSession(a.id, 's2');
    database.setTaskSession(a.id, { jobId: null, sessionId: null });
    expect(
      database
        .getTaskSessions(a.id)
        .map((s) => s.sessionId)
        .sort(),
    ).toEqual(['s1', 's2']);
  });

  it('records nothing for a task deleted before its last hook came', () => {
    const a = database.saveTask({ ...base, name: 'a' });
    database.deleteTask(a.id);
    expect(database.noteTaskSession(a.id, 's1')).toBe(false);
    expect(database.getTaskSessions(a.id)).toEqual([]);
  });

  it("records where a session's transcript is, follows it when it moves, and keeps it when unnamed", () => {
    const a = database.saveTask({ ...inPlace, name: 'a' });
    database.noteTaskSession(a.id, 's1');
    expect(database.getTaskSessions(a.id)).toEqual([{ sessionId: 's1', transcriptPath: null }]);
    database.noteTaskSession(a.id, 's1', '/c/projects/-repo/s1.jsonl');
    database.noteTaskSession(a.id, 's1', '/c/projects/-repo-wt/s1.jsonl');
    database.noteTaskSession(a.id, 's1');
    expect(database.getTaskSessions(a.id)).toEqual([
      { sessionId: 's1', transcriptPath: '/c/projects/-repo-wt/s1.jsonl' },
    ]);
  });

  it("drops the token total's stamp for a session or transcript path new to the task, only then", () => {
    const a = database.saveTask({ ...inPlace, name: 'a' });
    database.noteTaskSession(a.id, 's0');
    const readAt = new Date('2026-01-02T03:04:05.678Z');
    /** Whether the note was news, and whether the stamp of a read before it survived. */
    const note = (...session: [string, string?]) => {
      database.recordTokenRead(a.id, wholeRead('s0', 100, 1.5), readAt);
      const isNew = database.noteTaskSession(a.id, ...session);
      return { isNew, stamped: database.getTask(a.id)!.tokensBackfilledAt !== null };
    };
    const news = { isNew: true, stamped: false };
    const known = { isNew: false, stamped: true };
    expect(note('s1')).toEqual(news);
    expect(note('s1')).toEqual(known);
    expect(note('s1', '/c/projects/-repo-wt/s1.jsonl')).toEqual(news);
    expect(note('s1', '/c/projects/-repo-wt/s1.jsonl')).toEqual(known);
    expect(note('s1')).toEqual(known);
    expect(database.getTask(a.id)?.totalTokens).toBe(100);
  });

  it('tells a folder other tasks share, archived ones included, from a task of its own', () => {
    const a = database.saveTask({ ...inPlace, name: 'a' });
    const wt = database.saveTask({ ...base, name: 'wt' });
    expect(database.sharesTranscriptDir(a)).toBe(false);
    const b = database.saveTask({ ...inPlace, name: 'b' });
    database.archiveTask(b.id);
    expect(database.sharesTranscriptDir(a)).toBe(true);
    expect(database.sharesTranscriptDir(wt)).toBe(false);
  });
});

describe('DatabaseService tasks: order, links and shelving', () => {
  it("orders a project's tasks newest first, then as reordered, leaving another project's alone", () => {
    raw.prepare(`INSERT INTO projects (id, name, path) VALUES ('p2', 'q', '/other')`).run();
    const a = database.saveTask({ ...base, name: 'a', path: '/repo/a' });
    const b = database.saveTask({ ...base, name: 'b', path: '/repo/b' });
    const other = database.saveTask({ ...base, projectId: 'p2', name: 'o', path: '/o' });
    expect(database.getTasks('p1').map((t) => t.name)).toEqual(['b', 'a']);
    database.reorderTasks('p1', [a.id, b.id, other.id]);
    expect(database.getTasks('p1').map((t) => [t.name, t.sortOrder])).toEqual([
      ['a', 0],
      ['b', 1],
    ]);
    expect(database.getTask(other.id)?.sortOrder).toBe(other.sortOrder);
  });

  it('replaces the context prompt and the linked items', () => {
    const t = database.saveTask({ ...base, name: 'a', contextPrompt: 'old' });
    const items = [{ provider: 'github' as const, id: 7, title: 'Bug', url: 'u' }];
    database.setTaskContextPrompt(t.id, 'new');
    database.setTaskLinkedItems(t.id, items);
    expect(database.getTask(t.id)).toMatchObject({
      contextPrompt: 'new',
      linkedItems: items,
    });
  });

  it('finds a task by its folder', () => {
    const t = database.saveTask({ ...base, name: 'a' });
    expect(database.getTaskByPath(base.path)?.id).toBe(t.id);
    expect(database.getTaskByPath('/nowhere')).toBeUndefined();
  });

  it('shelves a task when it or its project is archived', () => {
    const t = database.saveTask({ ...base, name: 'a' });
    expect(database.isTaskShelved(database.getTask(t.id)!)).toBe(false);
    raw.prepare(`UPDATE projects SET archived_at = 'now' WHERE id = 'p1'`).run();
    expect(database.isTaskShelved(database.getTask(t.id)!)).toBe(true);
    raw.prepare(`UPDATE projects SET archived_at = NULL WHERE id = 'p1'`).run();
    database.archiveTask(t.id);
    expect(database.isTaskShelved(database.getTask(t.id)!)).toBe(true);
  });
});

describe('DatabaseService tasks: the supervisor job', () => {
  it('records the job, stops it, and clears the stop with the next one', () => {
    const t = database.saveTask({ ...base, name: 'a' });
    database.setTaskSession(t.id, { jobId: 'j1', sessionId: 's1' });
    expect(database.getTask(t.id)).toMatchObject({
      jobId: 'j1',
      sessionId: 's1',
      sessionStoppedAt: null,
    });
    database.markTaskSessionStopped(t.id);
    expect(database.getTask(t.id)?.sessionStoppedAt).toEqual(expect.any(String));
    database.setTaskSession(t.id, { jobId: 'j2', sessionId: 's1' });
    expect(database.getTask(t.id)).toMatchObject({ jobId: 'j2', sessionStoppedAt: null });
  });

  it('lists the tasks with a job, shelved when they or their project are archived, with their settings generation', () => {
    raw.prepare(`INSERT INTO projects (id, name, path) VALUES ('p2', 'q', '/other')`).run();
    const open = database.saveTask({ ...base, name: 'open', path: '/repo/a' });
    const archived = database.saveTask({ ...base, name: 'archived', path: '/repo/b' });
    const inArchived = database.saveTask({
      ...base,
      projectId: 'p2',
      name: 'x',
      path: '/o',
    });
    database.saveTask({ ...base, name: 'no job', path: '/repo/c' });
    database.setTaskSession(open.id, { jobId: 'j1', sessionId: null });
    database.setTaskSession(archived.id, { jobId: 'j2', sessionId: null });
    database.setTaskSession(inArchived.id, { jobId: 'j3', sessionId: null });
    database.setTaskSettingsGeneration(open.id, 4);
    database.archiveTask(archived.id);
    raw.prepare(`UPDATE projects SET archived_at = 'now' WHERE id = 'p2'`).run();
    const listed = database
      .getTasksWithSessions()
      .map((t) => [t.name, t.shelved, t.settingsGeneration] as const)
      .sort(([x], [y]) => x.localeCompare(y));
    expect(listed).toEqual([
      ['archived', true, 0],
      ['open', false, 4],
      ['x', true, 0],
    ]);
  });
});

describe('DatabaseService tasks: token stats', () => {
  it('sums every task, archived ones too, and lists each with when its transcripts were read', () => {
    const a = database.saveTask({ ...base, name: 'a', path: '/repo/a' });
    const b = database.saveTask({ ...base, name: 'b', path: '/repo/b' });
    expect(database.getGlobalTokenStats()).toEqual({
      totalTokens: 0,
      totalCostUsd: 0,
      taskCount: 2,
    });
    const readAt = new Date('2026-01-02T03:04:05.678Z');
    for (const { id } of [a, b]) database.noteTaskSession(id, 's0');
    database.recordTokenRead(a.id, wholeRead('s0', 100, 1.5), readAt);
    database.recordTokenRead(b.id, wholeRead('s0', 20, 0.25), readAt);
    database.archiveTask(b.id);
    expect(database.getGlobalTokenStats()).toEqual({
      totalTokens: 120,
      totalCostUsd: 1.75,
      taskCount: 2,
    });
    expect(database.getTask(a.id)).toMatchObject({
      totalTokens: 100,
      totalCostUsd: 1.5,
      tokensBackfilledAt: readAt.toISOString(),
    });
    const c = database.saveTask({ ...base, name: 'c', path: '/repo/c' });
    const read = { previousPath: null, tokensBackfilledAt: readAt.toISOString() };
    expect(database.listTokenStatsReads()).toEqual([
      { id: a.id, path: '/repo/a', ...read },
      { id: b.id, path: '/repo/b', ...read },
      { id: c.id, path: '/repo/c', previousPath: null, tokensBackfilledAt: null },
    ]);
  });
});

describe('DatabaseService tasks: remote control', () => {
  it('is unset until written, and a new job for the task keeps it', () => {
    const t = database.saveTask({ ...base, name: 'a' });
    expect(database.getTaskRemoteControl(t.id)).toBeNull();
    database.setTaskRemoteControl(t.id, 'on');
    database.setTaskSession(t.id, { jobId: null, sessionId: null });
    expect(database.getTaskRemoteControl(t.id)).toBe('on');
    database.saveTask({ ...base, name: 'b', path: '/repo/b' });
    expect([...database.getRemoteControlChoices()]).toEqual([[t.id, 'on']]);
  });
});

it('keeps which session a task began as a copy of out of its row, over a restart of its session', () => {
  const t = database.saveTask({ ...base, name: 'copy' });
  expect(database.getForkedFrom(t.id)).toBeNull();
  expect(database.getOwedCopy(t.id)).toBeNull();
  database.setForkedFrom(t.id, { sessionId: 'main-session', home: 'default' });
  database.setTaskSession(t.id, { jobId: 'j', sessionId: 's' });
  expect(database.getOwedCopy(t.id)).toBe('main-session');
  database.settleCopy(t.id);
  expect(database.getOwedCopy(t.id)).toBeNull();
  expect(database.getForkedFrom(t.id)).toBe('main-session');
  expect(database.getTask(t.id)).not.toHaveProperty('forkedFrom');
  expect(database.getTask(t.id)).not.toHaveProperty('copyOwed');
});

it('finds the task a session is of', () => {
  const t = database.saveTask({ ...base, name: 'main' });
  database.noteTaskSession(t.id, 'its-session');
  expect(database.getTaskOfSession('its-session')).toBe(t.id);
  expect(database.getTaskOfSession('unknown')).toBeNull();
});

describe("DatabaseService: the app's settings", () => {
  it('keep a value per key, a new one in its place, and none of a write that fails', () => {
    expect(database.getAppSettings().size).toBe(0);
    database.setAppSettings({ a: '1', b: '2' });
    database.setAppSettings({ b: '3' });
    expect(() => database.setAppSettings({ a: '9', c: null as never })).toThrow();
    expect(Object.fromEntries(database.getAppSettings())).toEqual({ a: '1', b: '3' });
  });
});
