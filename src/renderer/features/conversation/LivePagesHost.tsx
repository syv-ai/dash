import { lazy, Suspense } from 'react';
import { useLivePages } from './livePages';

const PageFrames = lazy(() => import('./PageFrames').then((m) => ({ default: m.PageFrames })));

/** Draws the widgets' pages, for as long as the app is open: they run on as their conversation is left. */
export function LivePagesHost() {
  const isAny = useLivePages((s) => s.pages.length > 0);
  if (!isAny) return null;
  return (
    <Suspense>
      <PageFrames />
    </Suspense>
  );
}
