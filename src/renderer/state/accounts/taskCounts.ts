import { createResource, request } from '@renderer/platform';

/** How many open tasks are on each account, by its id: one key, for all of them. */
export const accountTaskCounts = createResource<'all', Record<string, number>>({
  name: 'accountTaskCounts',
  key: (k) => k,
  fetch: () => request('accounts:countTasks'),
  staleMs: 0,
});
