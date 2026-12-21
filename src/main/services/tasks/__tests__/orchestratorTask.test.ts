import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { Project, StoredTask } from '@shared/types';
import { ORCHESTRATOR_PROJECT_ID, ORCHESTRATOR_TASK_ID } from '@shared/orchestrator';

// The rows as the database holds them; the lifecycle and the trust record are spies.
const db = vi.hoisted(() => ({
  project: undefined as Project | undefined,
  task: undefined as StoredTask | undefined,
}));
const m = vi.hoisted(() => ({
  saveProject: vi.fn(),
  moveTaskFolder: vi.fn(),
  createTask: vi.fn(async () => ({})),
  updateTask: vi.fn(),
  recordWorkspaceTrust: vi.fn(async (_dir: string) => {}),
}));
vi.mock('@main/db', () => ({
  databaseService: {
    getProject: () => db.project,
    getTask: () => db.task,
    saveProject: m.saveProject,
    moveTaskFolder: m.moveTaskFolder,
  },
}));
vi.mock('@main/services/claude', () => ({ recordWorkspaceTrust: m.recordWorkspaceTrust }));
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
  it('makes its folder, trusts it, and makes the project and task as any task is made', async () => {
    await ensureOrchestratorTask(userData);
    expect(fs.statSync(folder()).isDirectory()).toBe(true);
    expect(m.recordWorkspaceTrust).toHaveBeenCalledWith(folder());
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

  it('marks its project no repository again, even when the folder seems one', async () => {
    seedRows(folder());
    db.project = { ...db.project!, isGitRepo: true };
    await ensureOrchestratorTask(userData);
    expect(m.saveProject).toHaveBeenCalledWith(expect.objectContaining({ isGitRepo: false }));
  });

  it('still makes the rows when the trust record fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    m.recordWorkspaceTrust.mockRejectedValueOnce(new Error('EACCES'));
    await ensureOrchestratorTask(userData);
    expect(m.createTask).toHaveBeenCalledOnce();
  });
});
