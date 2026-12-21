import fs from 'fs';
import path from 'path';
import { databaseService } from '@main/db';
import {
  ORCHESTRATOR_FOLDER_NAME,
  ORCHESTRATOR_PROJECT_ID,
  ORCHESTRATOR_TASK_ID,
} from '@shared/orchestrator';
import { createTask, updateTask } from './taskLifecycle';

const NAME = 'Orchestrator';

/**
 * Make Dash's orchestrator there at boot, or repair what must hold for it: its
 * folder exists (and moved with the data folder), neither row is archived (an
 * older build on the same data can archive them), and its task keeps Dash
 * access, stays protected and never skips permission prompts. The task is made the way any task is (`createTask`); its
 * session starts only once the person opens it.
 */
export async function ensureOrchestratorTask(userDataDir: string): Promise<void> {
  const folder = path.join(userDataDir, ORCHESTRATOR_FOLDER_NAME);
  fs.mkdirSync(folder, { recursive: true });

  const project = databaseService.getProject(ORCHESTRATOR_PROJECT_ID);
  if (!project || project.path !== folder) {
    databaseService.saveProject({
      id: ORCHESTRATOR_PROJECT_ID,
      name: NAME,
      path: folder,
      isGitRepo: false,
      gitRemote: null,
      gitBranch: null,
      baseRef: null,
    });
  }
  if (project?.archivedAt) databaseService.setProjectArchived(ORCHESTRATOR_PROJECT_ID, false);

  const task = databaseService.getTask(ORCHESTRATOR_TASK_ID);
  if (!task) {
    await createTask(
      {
        kind: 'in-place-no-git',
        projectId: ORCHESTRATOR_PROJECT_ID,
        name: NAME,
        permissionMode: 'default',
        // Claude Code's own default model: no `--model`.
        model: 'default',
        dashAccess: true,
        protected: true,
      },
      { startSession: false, source: 'builtin', id: ORCHESTRATOR_TASK_ID },
    );
    return;
  }
  databaseService.moveTaskFolder(task.id, folder);
  if (task.archivedAt) databaseService.restoreTask(task.id);
  // A bypass mode stored before the refusal of one existed goes back to the default.
  const bypass = task.permissionMode === 'bypassPermissions';
  if (!task.dashAccess || !task.protected || bypass) {
    updateTask(task.id, {
      dashAccess: true,
      protected: true,
      ...(bypass && { permissionMode: 'default' }),
    });
  }
}
