import { describe, it, expect, beforeEach, vi } from 'vitest';
import Database from 'better-sqlite3';

let db: Database.Database;
vi.mock('@main/db/client', () => ({ getRawDb: () => db }));

import { runMigrations } from '@main/db';
import { DrawerTabsService } from '../DrawerTabsService';

/** A migrated in-memory database (the one schema, foreign keys on) with tasks t1 and t2. */
function makeDb() {
  db = new Database(':memory:');
  runMigrations({ hasGit: () => false });
  db.prepare(`INSERT INTO projects (id, name, path) VALUES ('p1', 'p', '/repo')`).run();
  const task = db.prepare(
    `INSERT INTO tasks (id, project_id, name, branch, path) VALUES (?, 'p1', ?, 'b', '/repo')`,
  );
  task.run('t1', 't1');
  task.run('t2', 't2');
  return db;
}

describe('DrawerTabsService', () => {
  let svc: DrawerTabsService;

  beforeEach(() => {
    svc = new DrawerTabsService(makeDb());
  });

  it('list() returns empty for a task with no tabs', () => {
    expect(svc.list('t1')).toEqual([]);
  });

  it('add() inserts a tab and makes it active when it is the first', () => {
    const tab = svc.add('t1', { kind: 'shell', label: '1' });
    expect(tab.taskId).toBe('t1');
    expect(tab.position).toBe(0);
    expect(svc.list('t1')).toEqual([tab]);
    expect(svc.getActive('t1')).toBe(tab.id);
  });

  it('add() preserves position order across multiple tabs', () => {
    const a = svc.add('t1', { kind: 'shell', label: '1' });
    const b = svc.add('t1', { kind: 'shell', label: '2' });
    const c = svc.add('t1', {
      kind: 'tui',
      label: 'Ports',
      featureId: 'ports',
      id: 'tui:ports:t1',
    });
    expect(svc.list('t1').map((t) => t.id)).toEqual([a.id, b.id, c.id]);
    expect(c.featureId).toBe('ports');
  });

  it('add() never auto-activates a tui tab, even as the first tab', () => {
    const tui = svc.add('t1', {
      kind: 'tui',
      label: 'Ports',
      featureId: 'ports',
      id: 'tui:ports:t1',
    });
    expect(svc.getActive('t1')).toBeNull();
    expect(svc.list('t1').map((t) => t.id)).toEqual([tui.id]);
  });

  it('add() activates a non-tui tab when the task has no active tab', () => {
    svc.add('t1', { kind: 'tui', label: 'Ports', featureId: 'ports', id: 'tui:ports:t1' });
    const shell = svc.add('t1', { kind: 'shell', label: '1' });
    expect(svc.getActive('t1')).toBe(shell.id);
  });

  it('ensureShell twice leaves one shell tab', () => {
    const first = svc.ensureShell('t1', { id: 'shell:t1', label: '1' });
    const second = svc.ensureShell('t1', { id: 'shell:t1', label: '1' });
    expect(first?.id).toBe('shell:t1');
    expect(second).toBeNull();
    expect(svc.list('t1').map((t) => t.id)).toEqual(['shell:t1']);
  });

  it('ensureShell after a TUI tab still adds the shell and makes it active', () => {
    svc.add('t1', { kind: 'tui', label: 'Ports', featureId: 'ports', id: 'tui:ports:t1' });
    svc.ensureShell('t1', { id: 'shell:t1', label: '1' });
    expect(svc.list('t1').map((t) => t.kind)).toEqual(['tui', 'shell']);
    expect(svc.getActive('t1')).toBe('shell:t1');
  });

  it('ensureShell leaves a task with any shell alone', () => {
    svc.add('t1', { kind: 'shell', label: '2', id: 'shell:t1:tX' });
    expect(svc.ensureShell('t1', { id: 'shell:t1', label: '1' })).toBeNull();
    expect(svc.list('t1')).toHaveLength(1);
  });

  it('close() removes the tab and reassigns active to the next remaining', () => {
    const a = svc.add('t1', { kind: 'shell', label: '1' });
    const b = svc.add('t1', { kind: 'shell', label: '2' });
    svc.setActive('t1', b.id);
    svc.close(b.id);
    expect(svc.list('t1').map((t) => t.id)).toEqual([a.id]);
    expect(svc.getActive('t1')).toBe(a.id);
  });

  it('close() clears active when the last tab is removed', () => {
    const a = svc.add('t1', { kind: 'shell', label: '1' });
    svc.close(a.id);
    expect(svc.list('t1')).toEqual([]);
    expect(svc.getActive('t1')).toBeNull();
  });

  it('setActive() rejects unknown tab id', () => {
    expect(() => svc.setActive('t1', 'nonexistent')).toThrow();
  });

  it('onChange() fires when the task list changes', () => {
    const calls: number[] = [];
    const unsub = svc.onChange('t1', () => calls.push(1));
    svc.add('t1', { kind: 'shell', label: '1' });
    svc.add('t1', { kind: 'shell', label: '2' });
    svc.add('t2', { kind: 'shell', label: '1' }); // different task — must not fire
    unsub();
    svc.add('t1', { kind: 'shell', label: '3' }); // after unsub — must not fire
    expect(calls.length).toBe(2);
  });

  it('sweepEphemeralTabs() removes all tui rows and clears stale active pointers', () => {
    const shell = svc.add('t1', { kind: 'shell', label: '1' });
    const tui = svc.add('t1', {
      kind: 'tui',
      featureId: 'ports',
      label: 'Ports',
      id: 'tui:ports:t1',
    });
    svc.setActive('t1', tui.id);
    expect(svc.getActive('t1')).toBe(tui.id);

    const swept = svc.sweepEphemeralTabs();

    expect(swept).toEqual(['t1']);
    expect(svc.list('t1').map((t) => t.id)).toEqual([shell.id]);
    // Active pointed at the TUI — it gets cleared (renderer will pick another
    // tab the next time it refreshes).
    expect(svc.getActive('t1')).toBeNull();
  });

  it('sweepEphemeralTabs() also sweeps service tabs', () => {
    svc.add('t1', { kind: 'service', label: 'Web', featureId: 'ports', id: 'service:t1:web' });
    const shell = svc.add('t1', { kind: 'shell', label: '1', id: 'shell:t1' });
    svc.sweepEphemeralTabs();
    expect(svc.list('t1').map((t) => t.id)).toEqual([shell.id]);
  });

  it('sweepEphemeralTabs() is a no-op when no tui rows exist', () => {
    svc.add('t1', { kind: 'shell', label: '1' });
    expect(svc.sweepEphemeralTabs()).toEqual([]);
    expect(svc.list('t1')).toHaveLength(1);
  });

  it('deleting a task deletes its tabs, and only its tabs', () => {
    svc.add('t1', { kind: 'shell', label: '1' });
    const other = svc.add('t2', { kind: 'shell', label: '1' });
    db.prepare(`DELETE FROM tasks WHERE id = 't1'`).run();
    expect(svc.list('t1')).toEqual([]);
    expect(svc.list('t2')).toEqual([other]);
  });
});
