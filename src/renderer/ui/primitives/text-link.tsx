import * as React from 'react';
import { cn } from '@renderer/lib';
import { Button } from './button';
import { linkBase, linkClass } from './styles';

/**
 * The places a link keeps the ink of the text around it, not link blue, and
 * still underlines on hover (PR-review log D274, user-requested, each by name): the review
 * header's PR title, Files' "n commits ahead, m behind" and the task header's
 * branch. A closed list, not a look: a new place is a logged decision and a
 * new member here.
 */
export type InkLinkSite = 'review-title' | 'sync-text' | 'task-branch';

/** RFC 3986's scheme: a letter, then letters, digits, `+`, `-` or `.`, then `:`. */
const hasScheme = (href: string) => /^[a-z][a-z\d+.-]*:/i.test(href);

/**
 * A link inside text. An `href` with a scheme leaves the app: a click is
 * always prevented (no Alt-click download, no navigation) and opens a new
 * window, which main's window-open handler hands to its link opener
 * (`setWindowOpenHandler`, window.ts; D167), so the primitive never reaches
 * main itself (D94). An `href` without one goes nowhere. An `href` renders an `<a>`;
 * without one, `onClick` acts in the app through a `Button` in the same look
 * (`variant="link"`): an `<a>` is only ever a real link.
 */
export function TextLink({
  href,
  onClick,
  title,
  inkAt,
  tabIndex,
  truncate = false,
  children,
}: {
  /** A URL, opened through main's link opener, which decides whether and how. */
  href?: string;
  onClick?: () => void;
  title?: string;
  /** One of the logged places that keeps its text's ink (PR-review log D274). */
  inkAt?: InkLinkSite;
  /** -1 takes it out of the Tab order: a link inside a roving container,
   *  reached by Tab only from the container's current item. */
  tabIndex?: number;
  /** An action in a parent that truncates (a commit's subject): a button is
   *  an atomic inline box, so it can't ellipsize as part of its line and
   *  ellipsizes inside itself, as wide as the line allows. A link with an
   *  `href` is inline and needs none. */
  truncate?: boolean;
  children: React.ReactNode;
}) {
  const look = inkAt ? linkBase : linkClass;
  if (href) {
    const leaves = hasScheme(href);
    return (
      <a
        href={href}
        target={leaves ? '_blank' : undefined}
        rel={leaves ? 'noreferrer' : undefined}
        title={title}
        tabIndex={tabIndex}
        className={look}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onClick?.();
          if (leaves) window.open(href, '_blank', 'noopener');
        }}
      >
        {children}
      </a>
    );
  }
  return (
    <Button
      variant="link"
      title={title}
      tabIndex={tabIndex}
      className={cn(
        // An ink site's action keeps its text's ink, as its link does.
        inkAt && 'text-inherit',
        // `overflow: clip`, not `hidden`: a scroll container's baseline is
        // its bottom edge, which lifts it off the line.
        truncate && 'overflow-clip text-ellipsis whitespace-nowrap',
      )}
      onClick={() => onClick?.()}
    >
      {children}
    </Button>
  );
}
