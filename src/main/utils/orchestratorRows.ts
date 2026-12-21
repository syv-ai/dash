import { isOrchestratorProject, isOrchestratorTask } from '@shared/orchestrator';
import { IpcError } from './errors';

/**
 * The orchestrator and its project stay as long as Dash does: an archive or a
 * delete of either is refused, whoever asks. Checked before any other refusal
 * (a task's protection among them), so the reason given is the one that holds.
 */
export function assertNotOrchestrator(what: { taskId: string } | { projectId: string }): void {
  if ('taskId' in what ? isOrchestratorTask(what.taskId) : isOrchestratorProject(what.projectId)) {
    throw new IpcError("Dash's orchestrator can't be archived or deleted", 'VALIDATION');
  }
}
