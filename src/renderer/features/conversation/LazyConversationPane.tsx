import { lazy } from 'react';

/** A task's conversation, in a chunk of its own: with the setting off nobody loads it. Draw it under a Suspense boundary. */
export const ConversationPane = lazy(() =>
  import('./ConversationPane').then((m) => ({ default: m.ConversationPane })),
);
