import type { SessionNames } from '@shared/slashCommands';
import { createResource, request } from '@renderer/platform';

/** What `/` and `@` can name in a task's session, files aside. */
export const sessionNames = createResource<string, SessionNames>({
  name: 'conversation.names',
  key: (taskId) => taskId,
  fetch: (taskId) => request('conversation:names', { taskId }),
  // Read again for each draft that names something: a skill may be new.
  staleMs: 0,
});
