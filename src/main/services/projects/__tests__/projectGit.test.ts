import { beforeEach, describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';

// Re-detection on the real SQLite schema (in memory), so a test sees what the
// row keeps; git's answers are the test's, as is the moment they arrive.
let raw: Database.Database;
let db: ReturnType<typeof drizzle>;
vi.mock('@main/db/client', () => ({ getDb: () => db, getRawDb: () => raw, initDb: () => db }));

const m = vi.hoisted(() => ({
  hasGit: vi.fn((_dir: string) => true),
  detectRepo: vi.fn(),
  broadcast: vi.fn(),
}));
vi.mock('@main/services/git', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  hasGit: m.hasGit,
  detectRepo: m.detectRepo,
}));
vi.mock('../projectEvents', () => ({ broadcastProjectChanged: m.broadcast }));

import { databaseService, runMigrations } from '@main/db';
import { redetectProjectGitAt } from '../projectGit';

/** `detectRepo`'s answer, given when the test says. */
function detectLater() {
  let answer!: () => void;
  m.detectRepo.mockImplementation(
    () =>
      new Promise((resolve) => {
        answer = () => resolve({ isGitRepo: true, remote: 'git@host:o/r.git', branch: 'main' });
      }),
  );
  return () => answer();
}

/** Lets the pending `detectRepo` call start. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

beforeEach(() => {
  raw = new Database(':memory:');
  db = drizzle(raw);
  runMigrations({ hasGit: () => false });
  databaseService.initialize({
    hasGit: () => false,
    watches: { syncMemoryWatches: () => {}, syncGitPresenceWatches: () => {} },
  });
  m.hasGit.mockReset().mockReturnValue(true);
  m.detectRepo.mockReset();
  m.broadcast.mockReset();
  databaseService.saveProject({ id: 'p1', name: 'app', path: '/code/app', isGitRepo: false });
});

describe('redetectProjectGitAt', () => {
  it("records a new repository's git facts on the project at that folder and says so", async () => {
    const answer = detectLater();
    const done = redetectProjectGitAt('/code/app');
    await settle();
    answer();
    await done;
    expect(databaseService.getProject('p1')).toMatchObject({
      name: 'app',
      isGitRepo: true,
      gitRemote: 'git@host:o/r.git',
      gitBranch: 'main',
    });
    expect(m.broadcast).toHaveBeenCalledWith('p1');
  });

  it('keeps a rename made while git was being read', async () => {
    const answer = detectLater();
    const done = redetectProjectGitAt('/code/app');
    await settle();
    databaseService.saveProject({ id: 'p1', name: 'renamed' });
    answer();
    await done;
    expect(databaseService.getProject('p1')).toMatchObject({ name: 'renamed', isGitRepo: true });
  });

  it('records nothing, and logs nothing, for a project deleted while git was being read', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const answer = detectLater();
    const done = redetectProjectGitAt('/code/app');
    await settle();
    databaseService.deleteProject('p1');
    answer();
    await done;
    expect(databaseService.getProject('p1')).toBeUndefined();
    expect(m.broadcast).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it('leaves a folder no project is at, and a project whose git presence is unchanged', async () => {
    await redetectProjectGitAt('/elsewhere');
    m.hasGit.mockReturnValue(false);
    await redetectProjectGitAt('/code/app');
    expect(m.detectRepo).not.toHaveBeenCalled();
    expect(m.broadcast).not.toHaveBeenCalled();
  });
});
