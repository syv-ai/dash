import { describe, it, expect, vi, beforeEach } from 'vitest';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import * as schema from '../schema';

let raw: Database.Database;
let db: ReturnType<typeof drizzle<typeof schema>>;
vi.mock('../client', () => ({ getDb: () => db, getRawDb: () => raw, initDb: () => db }));

import { runMigrations } from '../migrate';
import { DatabaseService } from '../DatabaseService';

beforeEach(() => {
  raw = new Database(':memory:');
  db = drizzle(raw, { schema });
  runMigrations({ hasGit: () => false });
  raw.prepare(`INSERT INTO projects (id, name, path) VALUES ('p1', 'p', '/repo')`).run();
});

const task = (name: string) =>
  DatabaseService.saveTask({ projectId: 'p1', branch: name, path: `/repo/${name}`, name });

const port = (label: string, hostPort: number) => ({
  label,
  envVar: `${label.toUpperCase()}_PORT`,
  defaultPort: 3000,
  hostPort,
  source: 'hash' as const,
  runCommand: null,
  stopCommand: null,
  logsCommand: null,
  cwd: null,
});

describe('DatabaseService task ports', () => {
  it("replaces a task's ports with each snapshot and lists them by label", () => {
    const t = task('a');
    DatabaseService.setTaskPorts(t.id, [port('web', 4001), port('api', 4002)]);
    const second = DatabaseService.setTaskPorts(t.id, [port('web', 4003), port('db', 4004)]);
    expect(second.map((p) => [p.label, p.hostPort])).toEqual([
      ['db', 4004],
      ['web', 4003],
    ]);
    expect(second[0]).toMatchObject({ taskId: t.id, envVar: 'DB_PORT', source: 'hash' });
    expect(DatabaseService.getTaskPorts(t.id)).toEqual(second);
    expect(DatabaseService.setTaskPorts(t.id, [])).toEqual([]);
  });

  it("counts the host ports other open tasks hold, never an archived task's or the one asking", () => {
    const a = task('a');
    const b = task('b');
    const archived = task('c');
    DatabaseService.setTaskPorts(a.id, [port('web', 4001)]);
    DatabaseService.setTaskPorts(b.id, [port('web', 4002), port('api', 4003)]);
    DatabaseService.setTaskPorts(archived.id, [port('web', 4004)]);
    DatabaseService.archiveTask(archived.id);
    expect([...DatabaseService.getTakenHostPorts()].sort()).toEqual([4001, 4002, 4003]);
    expect([...DatabaseService.getTakenHostPorts(b.id)]).toEqual([4001]);
  });
});
