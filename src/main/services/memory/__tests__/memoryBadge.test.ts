import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import Database from 'better-sqlite3';
import { removeDir } from '@shared/__tests__/helpers/removeDir';

const project = { id: 'p', path: '', isGitRepo: false };

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }));
vi.mock('@main/db', async (actual) => ({
  ...(await actual<typeof import('@main/db')>()),
  databaseService: {
    getAllProjects: () => [project],
    getMemorySeenAt: () => null,
    sqlite: () => db,
  },
}));

import { runMigrations } from '@main/db';
import { memoryDates, memoryWatcher, resolveMemoryDir, startMemoryBadges } from '../index';
import { memoryDatesRepo } from '../memoryDatesRepo';

const db = new Database(':memory:');

let tmp: string;

beforeEach(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dash-membadge-')));
  vi.stubEnv('CLAUDE_CONFIG_DIR', path.join(tmp, 'claude'));
  project.path = path.join(tmp, 'project');
  fs.mkdirSync(project.path);
  runMigrations({ hasGit: () => false }, db);
  db.prepare(`INSERT INTO projects (id, name, path) VALUES ('p', 'p', ?)`).run(project.path);
});

afterEach(async () => {
  memoryWatcher.dispose();
  memoryDates.dispose();
  vi.unstubAllEnvs();
  await removeDir(tmp);
});

it('records when memories are added with no one looking at them', { timeout: 20_000 }, async () => {
  const dir = await resolveMemoryDir(project);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'old.md'), 'x');
  await startMemoryBadges();
  const held = () => memoryDatesRepo().get('p', dir);
  expect(held()).toEqual(new Map([['old.md', null]]));

  const added = path.join(dir, 'new.md');
  await vi.waitFor(
    () => {
      // Written until heard: a watch just started can miss the first event.
      if (!held()?.has('new.md')) fs.writeFileSync(added, 'x');
      expect(held()?.get('new.md')).toEqual(expect.any(Number));
    },
    // Longer than the watcher's debounce, which each write restarts.
    { timeout: 15_000, interval: 1000 },
  );
});
