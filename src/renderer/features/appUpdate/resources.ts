import { createResource, request } from '@renderer/platform';

/** Dash's version. One key; it never changes while Dash runs. */
export const dashVersion = createResource<'app', string>({
  name: 'dashVersion',
  key: () => 'app',
  fetch: () => request('app:getVersion'),
});
