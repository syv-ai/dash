import { lazy } from 'react';

let loading: Promise<typeof import('./EditorGroups')> | null = null;

/** The editor groups' chunk, loaded once: Monaco and the panes load when a
 *  task first expands on a file, not with the app. Expanding waits for it,
 *  so Monaco's start-up lands before the ease, not in it. */
export const loadEditorGroups = () => (loading ??= import('./EditorGroups'));

/** The editor's groups, in that chunk. Draw it under a Suspense boundary. */
export const EditorGroups = lazy(() =>
  loadEditorGroups().then((m) => ({ default: m.EditorGroups })),
);
