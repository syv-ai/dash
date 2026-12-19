import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TaskPort } from '@shared/ports';

/** An in-memory stand-in for the task_ports rows and the tasks they belong to. */
const db = vi.hoisted(() => ({
  ports: new Map<string, TaskPort[]>(),
  tasks: new Map<string, { id: string; path: string }>(),
  taken: new Set<number>(),
}));

vi.mock('@main/db', () => ({
  DatabaseService: {
    setTaskPorts: (taskId: string, rows: Omit<TaskPort, 'id' | 'taskId'>[]) => {
      const persisted = rows.map((r, i) => ({
        ...r,
        id: `${taskId}-${i}`,
        taskId,
        createdAt: '',
        updatedAt: '',
      })) as TaskPort[];
      db.ports.set(taskId, persisted);
      return persisted;
    },
    getTaskPorts: (taskId: string) => db.ports.get(taskId) ?? [],
    getTakenHostPorts: () => db.taken,
    getTask: (id: string) => db.tasks.get(id),
    getTaskByPath: (p: string) => [...db.tasks.values()].find((t) => t.path === p),
  },
}));

import { WorkspacePortsRuntime } from '../WorkspacePortsRuntime';

let dir: string;

const write = (rel: string, value: unknown) => {
  const abs = path.join(dir, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, typeof value === 'string' ? value : JSON.stringify(value));
};
const read = (rel: string) => fs.readFileSync(path.join(dir, rel), 'utf-8');
const exists = (rel: string) => fs.existsSync(path.join(dir, rel));

const PORTS = {
  ports: [
    { label: 'Web', envVar: 'WEB_PORT', defaultPort: 3000, run: 'pnpm dev' },
    { label: 'Report', port: 9323 },
  ],
  derived: { API_URL: 'http://localhost:${WEB_PORT}' },
};

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-ports-runtime-'));
  db.ports.clear();
  db.tasks.clear();
  db.taken = new Set();
  db.tasks.set('t1', { id: 't1', path: dir });
});

afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('WorkspacePortsRuntime.setupTask', () => {
  it('persists the allocated ports and writes the export file and the ignore lines', () => {
    write('.dash/ports.json', PORTS);
    const ports = WorkspacePortsRuntime.setupTask({
      taskId: 't1',
      worktreePath: dir,
      hashKey: 'k',
    });

    expect(ports.map((p) => [p.label, p.envVar, p.source, p.runCommand])).toEqual([
      ['Web', 'WEB_PORT', expect.any(String), 'pnpm dev'],
      ['Report', null, expect.any(String), null],
    ]);
    expect(WorkspacePortsRuntime.getPortsForTask('t1')).toEqual(ports);
    const web = ports[0]!.hostPort;
    expect(read('.env.worktree')).toContain(`export WEB_PORT='${web}'`);
    expect(read('.env.worktree')).toContain(`export API_URL='http://localhost:${web}'`);
    expect(read('.gitignore')).toBe(
      '# Dash — port management (generated per-worktree; do not commit)\n.dash/ports.local.json\n.env.worktree\n',
    );
  });

  it('allocates around ports other tasks hold', () => {
    write('.dash/ports.json', { ports: [{ label: 'Web', envVar: 'WEB_PORT', defaultPort: 3000 }] });
    const first = WorkspacePortsRuntime.setupTask({
      taskId: 't1',
      worktreePath: dir,
      hashKey: 'k',
    });
    db.taken = new Set([first[0]!.hostPort]);
    const second = WorkspacePortsRuntime.setupTask({
      taskId: 't1',
      worktreePath: dir,
      hashKey: 'k',
    });
    expect(second[0]!.hostPort).not.toBe(first[0]!.hostPort);
  });

  it('writes the export file ports.json names, and adds only the missing ignore lines', () => {
    write('.dash/ports.json', { ...PORTS, exportFile: 'env/ports.sh' });
    write('.gitignore', 'node_modules\n.dash/ports.local.json');
    WorkspacePortsRuntime.setupTask({ taskId: 't1', worktreePath: dir });

    expect(read('env/ports.sh')).toContain('export WEB_PORT=');
    expect(exists('.env.worktree')).toBe(false);
    expect(read('.gitignore')).toBe(
      'node_modules\n.dash/ports.local.json\n\n# Dash — port management (generated per-worktree; do not commit)\nenv/ports.sh\n',
    );
    WorkspacePortsRuntime.setupTask({ taskId: 't1', worktreePath: dir });
    expect(read('.gitignore').match(/env\/ports\.sh/g)).toHaveLength(1);
  });

  it('removes the export file when no port has an env var', () => {
    write('.env.worktree', 'stale');
    write('.dash/ports.json', { ports: [{ label: 'Report', port: 9323 }] });
    expect(WorkspacePortsRuntime.setupTask({ taskId: 't1', worktreePath: dir })).toHaveLength(1);
    expect(exists('.env.worktree')).toBe(false);
  });

  it('clears the rows and the export file without a ports.json, and reports a malformed one', () => {
    write('.dash/ports.json', PORTS);
    WorkspacePortsRuntime.setupTask({ taskId: 't1', worktreePath: dir });
    write('.dash/ports.json', '{ not json');
    const errors: string[] = [];

    expect(WorkspacePortsRuntime.setupTask({ taskId: 't1', worktreePath: dir }, errors)).toEqual(
      [],
    );
    expect(errors).not.toEqual([]);
    expect(db.ports.get('t1')).toEqual([]);
    expect(exists('.env.worktree')).toBe(false);
  });
});

describe('WorkspacePortsRuntime env', () => {
  it("gives a task's port vars with ports.json's derived ones, by task or by its folder", () => {
    write('.dash/ports.json', PORTS);
    const [web] = WorkspacePortsRuntime.setupTask({ taskId: 't1', worktreePath: dir });
    const env = { WEB_PORT: String(web!.hostPort), API_URL: `http://localhost:${web!.hostPort}` };

    expect(WorkspacePortsRuntime.getEnvForTask('t1')).toEqual(env);
    expect(WorkspacePortsRuntime.getEnvForWorktree(dir)).toEqual(env);
  });

  it('reads derived anew each call, so an edit applies without a new allocation', () => {
    write('.dash/ports.json', PORTS);
    WorkspacePortsRuntime.setupTask({ taskId: 't1', worktreePath: dir });
    write('.dash/ports.json', { ...PORTS, derived: { OTHER: 'x' } });
    expect(Object.keys(WorkspacePortsRuntime.getEnvForTask('t1'))).toEqual(['WEB_PORT', 'OTHER']);
  });

  it('is empty for an unknown task or folder, and for a task with no env-var port', () => {
    expect(WorkspacePortsRuntime.getEnvForTask('nope')).toEqual({});
    expect(WorkspacePortsRuntime.getEnvForWorktree('/nowhere')).toEqual({});
    write('.dash/ports.json', { ports: [{ label: 'Report', port: 9323 }], derived: { A: 'b' } });
    WorkspacePortsRuntime.setupTask({ taskId: 't1', worktreePath: dir });
    expect(WorkspacePortsRuntime.getEnvForTask('t1')).toEqual({});
  });
});
