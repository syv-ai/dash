import { createResource, request } from '@renderer/platform';

/** The task a session is of; null for none Dash knows. */
export const taskOfSession = createResource<string, string | null>({
  name: 'conversation.taskOfSession',
  key: (sessionId) => sessionId,
  fetch: (sessionId) => request('conversation:taskOfSession', { sessionId }),
});
