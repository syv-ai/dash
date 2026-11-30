import * as React from 'react';
import { cn } from '@renderer/lib';
import { focusRing } from './styles';

const linkBase = cn(
  'cursor-pointer rounded-sm underline-offset-2 transition-colors hover:underline',
  focusRing,
);

/**
 * The one link look (PR-review log D191, D272): the `link` colour, no underline until
 * hovered; it inherits size, weight and wrapping. Markdown's links take it
 * too; the only other look is `InkLinkSite`'s.
 */
export const linkClass = cn(linkBase, 'text-link');

/**
 * The places a link keeps the ink of the text around it, not link blue, and
 * still underlines on hover (PR-review log D274, user-requested, each by name): the review
 * header's PR title, Files' "n commits ahead, m behind" and the task header's
 * branch. A closed list, not a look: a new place is a logged decision and a
 * new member here.
 */
export type InkLinkSite = 'review-title' | 'sync-text' | 'task-branch';

const isWebUrl = (href: string) => /^https?:\/\//i.test(href);

/**
 * A link inside text. An http(s) `href` opens in the browser: a click is
 * always prevented (no Alt-click download, no navigation) and opens a new
 * window, which main's window-open handler sends to the system browser
 * (`setWindowOpenHandler`, window.ts), so the primitive never reaches main
 * itself (D94). Any other `href` goes nowhere. `onClick` acts in the app.
 * Both render an inline `<a>` (an action is a `role="button"` one, reached by
 * Tab and fired by Enter or Space), never a `<button>`: a button is an atomic
 * inline box, so a long link inside a truncating parent was cut off rather
 * than ellipsized.
 */
export function TextLink({
  href,
  onClick,
  title,
  inkAt,
  tabIndex,
  children,
}: {
  /** An http(s) URL, opened with the system browser. */
  href?: string;
  onClick?: () => void;
  title?: string;
  /** One of the logged places that keeps its text's ink (PR-review log D274). */
  inkAt?: InkLinkSite;
  /** -1 takes it out of the Tab order: a link inside a roving container,
   *  reached by Tab only from the container's current item. */
  tabIndex?: number;
  children: React.ReactNode;
}) {
  const look = inkAt ? linkBase : linkClass;
  if (href) {
    const web = isWebUrl(href);
    return (
      <a
        href={href}
        target={web ? '_blank' : undefined}
        rel={web ? 'noreferrer' : undefined}
        title={title}
        tabIndex={tabIndex}
        className={look}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onClick?.();
          if (web) window.open(href, '_blank', 'noopener');
        }}
      >
        {children}
      </a>
    );
  }
  const act = (e: React.SyntheticEvent) => {
    e.stopPropagation();
    onClick?.();
  };
  return (
    <a
      role="button"
      tabIndex={tabIndex ?? 0}
      title={title}
      className={look}
      onClick={act}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        act(e);
      }}
    >
      {children}
    </a>
  );
}
