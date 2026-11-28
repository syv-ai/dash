import { lazy } from 'react';

/** The editor's groups, in a chunk of their own: Monaco and the panes load
 *  when a task first expands on a file, not with the app. Draw it under a
 *  Suspense boundary. */
export const EditorGroups = lazy(() =>
  import('./EditorGroups').then((m) => ({ default: m.EditorGroups })),
);
