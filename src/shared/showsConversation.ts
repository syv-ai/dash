import { isOrchestratorTask } from './orchestrator';
import type { Task } from './types';

/** Whether a task's session shows as a conversation: its own choice, or else the setting's. The orchestrator always has its terminal. */
export const showsConversation = (
  { id, showConversation }: Pick<Task, 'id' | 'showConversation'>,
  byDefault: boolean,
): boolean => !isOrchestratorTask(id) && (showConversation ?? byDefault);
