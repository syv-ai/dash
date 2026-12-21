import fs from 'fs';
import path from 'path';
import { databaseService } from '@main/db';
import { recordWorkspaceTrust } from '@main/services/claude';
import {
  ORCHESTRATOR_FOLDER_NAME,
  ORCHESTRATOR_PROJECT_ID,
  ORCHESTRATOR_TASK_ID,
} from '@shared/orchestrator';
import { createTask, updateTask } from './taskLifecycle';

const NAME = 'Orchestrator';

/**
 * Make Dash's orchestrator there at boot, or repair what must hold for it: its
 * folder exists (and moved with the data folder), Claude Code trusts it (Dash
 * made it, so the person is never asked), and its task keeps Dash access and
 * stays protected. The task is made the way any task is (`createTask`); its
 * session starts only once the person opens it.
 */
export async function ensureOrchestratorTask(userDataDir: string): Promise<void> {
  const folder = path.join(userDataDir, ORCHESTRATOR_FOLDER_NAME);
  fs.mkdirSync(folder, { recursive: true });
  try {
    // Claude Code keys its trust by the folder's real path.
    await recordWorkspaceTrust(fs.realpathSync(folder));
  } catch (err) {
    // Its trust prompt still covers the folder when the session first starts.
    console.warn("[orchestrator] could not record Claude Code's trust in its folder:", err);
  }

  const project = databaseService.getProject(ORCHESTRATOR_PROJECT_ID);
  if (!project || project.path !== folder || project.isGitRepo) {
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
  if (!task.dashAccess || !task.protected) {
    updateTask(task.id, { dashAccess: true, protected: true });
  }
}
