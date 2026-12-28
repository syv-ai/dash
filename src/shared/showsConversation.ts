import { isOrchestratorTask } from './orchestrator';
import type { Task } from './types';

/** The first Claude Code that can: before it, a prompt in a background session took no answer in screen-reader mode, or no note. */
export const CONVERSATION_CLAUDE_VERSION = [2, 1, 348] as const;

/** Whether a task's session shows as a conversation: its own choice, or else the setting's. The orchestrator always has its terminal. */
export const showsConversation = (
  { id, showConversation }: Pick<Task, 'id' | 'showConversation'>,
  byDefault: boolean,
): boolean => !isOrchestratorTask(id) && (showConversation ?? byDefault);

/** What a task's own choice becomes to show its session that way: none where the setting says the same, so it goes by that again. */
export const choiceToShow = (asConversation: boolean, byDefault: boolean): boolean | null =>
  asConversation === byDefault ? null : asConversation;
