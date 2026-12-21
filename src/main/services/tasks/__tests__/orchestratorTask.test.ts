import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { Project, StoredTask } from '@shared/types';
import { ORCHESTRATOR_PROJECT_ID, ORCHESTRATOR_TASK_ID } from '@shared/orchestrator';

// The rows as the database holds them; the lifecycle is a spy.
const db = vi.hoisted(() => ({
  project: undefined as Project | undefined,
  task: undefined as StoredTask | undefined,
}));
const m = vi.hoisted(() => ({
  saveProject: vi.fn(),
  moveTaskFolder: vi.fn(),
  setProjectArchived: vi.fn(),
  restoreTask: vi.fn(),
  createTask: vi.fn(async () => ({})),
  updateTask: vi.fn(),
}));
vi.mock('@main/db', () => ({
  databaseService: {
    getProject: () => db.project,
    getTask: () => db.task,
    saveProject: m.saveProject,
    moveTaskFolder: m.moveTaskFolder,
    setProjectArchived: m.setProjectArchived,
    restoreTask: m.restoreTask,
  },
}));
vi.mock('../taskLifecycle', () => ({ createTask: m.createTask, updateTask: m.updateTask }));

import { ensureOrchestratorTask } from '../orchestratorTask';

let userData: string;
const folder = () => path.join(userData, 'orchestrator');

/** The rows a first boot leaves, in `dir`. */
function seedRows(dir: string, task: Partial<StoredTask> = {}): void {
  db.project = { id: ORCHESTRATOR_PROJECT_ID, path: dir, isGitRepo: false } as Project;
  db.task = {
    id: ORCHESTRATOR_TASK_ID,
    path: dir,
    dashAccess: true,
    protected: true,
    ...task,
  } as StoredTask;
}

beforeEach(() => {
  userData = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dash-orchestrator-')));
  db.project = undefined;
  db.task = undefined;
  vi.clearAllMocks();
});
afterEach(() => fs.rmSync(userData, { recursive: true, force: true }));

describe('ensureOrchestratorTask', () => {
  it('makes its folder and makes the project and task as any task is made', async () => {
    await ensureOrchestratorTask(userData);
    expect(fs.statSync(folder()).isDirectory()).toBe(true);
    expect(m.saveProject).toHaveBeenCalledWith(
      expect.objectContaining({
        id: ORCHESTRATOR_PROJECT_ID,
        name: 'Orchestrator',
        path: folder(),
        isGitRepo: false,
        gitRemote: null,
      }),
    );
    expect(m.createTask).toHaveBeenCalledWith(
      {
        kind: 'in-place-no-git',
        projectId: ORCHESTRATOR_PROJECT_ID,
        name: 'Orchestrator',
        permissionMode: 'default',
        model: 'default',
        dashAccess: true,
        protected: true,
      },
      { startSession: false, source: 'builtin', id: ORCHESTRATOR_TASK_ID },
    );
  });

  it('changes nothing on a later boot that finds the rows as they should be', async () => {
    seedRows(folder());
    await ensureOrchestratorTask(userData);
    expect(m.saveProject).not.toHaveBeenCalled();
    expect(m.createTask).not.toHaveBeenCalled();
    expect(m.updateTask).not.toHaveBeenCalled();
    expect(m.setProjectArchived).not.toHaveBeenCalled();
    expect(m.restoreTask).not.toHaveBeenCalled();
    expect(m.moveTaskFolder).toHaveBeenCalledWith(ORCHESTRATOR_TASK_ID, folder());
  });

  it('follows a moved data folder with both rows', async () => {
    seedRows('/old/userData/orchestrator');
    await ensureOrchestratorTask(userData);
    expect(m.saveProject).toHaveBeenCalledWith(expect.objectContaining({ path: folder() }));
    expect(m.moveTaskFolder).toHaveBeenCalledWith(ORCHESTRATOR_TASK_ID, folder());
    expect(m.createTask).not.toHaveBeenCalled();
  });

  it('turns Dash access and protection back on', async () => {
    seedRows(folder(), { dashAccess: false, protected: false });
    await ensureOrchestratorTask(userData);
    expect(m.updateTask).toHaveBeenCalledWith(ORCHESTRATOR_TASK_ID, {
      dashAccess: true,
      protected: true,
    });
  });

  it('puts a stored bypass permission mode back to the default', async () => {
    seedRows(folder(), { permissionMode: 'bypassPermissions' });
    await ensureOrchestratorTask(userData);
    expect(m.updateTask).toHaveBeenCalledWith(ORCHESTRATOR_TASK_ID, {
      dashAccess: true,
      protected: true,
      permissionMode: 'default',
    });
  });

  it('brings both rows back from the archive', async () => {
    seedRows(folder(), { archivedAt: '2026-12-01T00:00:00.000Z' });
    db.project = { ...db.project!, archivedAt: '2026-12-01T00:00:00.000Z' };
    await ensureOrchestratorTask(userData);
    expect(m.setProjectArchived).toHaveBeenCalledWith(ORCHESTRATOR_PROJECT_ID, false);
    expect(m.restoreTask).toHaveBeenCalledWith(ORCHESTRATOR_TASK_ID);
  });
});
