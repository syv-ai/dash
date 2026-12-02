import { createResource, ipc } from '@renderer/platform';

/** Dash's version. One key; it never changes while Dash runs. */
export const dashVersion = createResource<'app', string>({
  name: 'dashVersion',
  key: () => 'app',
  fetch: () => ipc().getAppVersion(),
});
