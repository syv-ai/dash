import { lazy, Suspense } from 'react';
import { createPortal } from 'react-dom';
import { ErrorBoundary } from '@renderer/ui/components';
import { useLivePages } from './livePages';

const PageFrame = lazy(() => import('./PageFrame').then((m) => ({ default: m.PageFrame })));

/**
 * Draws the widgets' pages for as long as the app is open, each into its own box, wherever that
 * is now: they run on as their conversation is left. No area of the app is around them, so each
 * catches its own errors.
 */
export function LivePagesHost() {
  const pages = useLivePages((s) => s.pages);
  return pages.map(({ key, name, html, box }) =>
    createPortal(
      <ErrorBoundary area="This page">
        <Suspense>
          <PageFrame name={name} html={html} />
        </Suspense>
      </ErrorBoundary>,
      box,
      String(key),
    ),
  );
}
