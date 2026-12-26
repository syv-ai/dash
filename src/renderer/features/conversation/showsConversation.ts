import { isOrchestratorTask } from '@shared/orchestrator';
import { useSettings } from '@renderer/state/settings';

/** Whether the task's session shows as a conversation; else its terminal does, as the orchestrator's always does. */
export const showsConversation = (taskId: string, state = useSettings.getState()): boolean =>
  state.showConversation && !isOrchestratorTask(taskId);
