import { createResource, request, type Resource } from '@renderer/platform';

/**
 * When each of a set of tasks' conversations last changed (epoch ms, by id),
 * in one read: the "Sleeping tasks" order (`byLastActive`). A sleeping task's
 * transcript doesn't change, so the set is read again only when it changes;
 * never fresh, so a set seen before (a task woke and slept again) reads anew.
 */
export const tasksLastActive: Resource<
  readonly string[],
  Record<string, number | null>
> = createResource({
  name: 'tasksLastActive',
  key: (ids) => [...ids].sort().join('\0'),
  staleMs: 0,
  fetch: (ids) => request('task:lastActive', [...ids]),
});
