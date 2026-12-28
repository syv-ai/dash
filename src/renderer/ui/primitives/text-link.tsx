import * as React from 'react';
import { cn } from '@renderer/lib';
import type { RovingRow } from '@renderer/ui/hooks';
import { Button } from './button';
import { linkBase, linkClass } from './styles';
import { Tooltip, type TooltipContent } from './tooltip';

/**
 * The places a link keeps the ink of the text around it, not link blue, and
 * still underlines on hover, each asked for by name: the review
 * header's PR title, Files' "n commits ahead, m behind", the task header's
 * branch and a file mentioned in a message to Claude (its ink is `named`). A closed list, not a look: a new place is a deliberate decision and a
 * new member here.
 */
export type InkLinkSite = 'review-title' | 'sync-text' | 'task-branch' | 'mention';

/** RFC 3986's scheme: a letter, then letters, digits, `+`, `-` or `.`, then `:`. */
const hasScheme = (href: string) => /^[a-z][a-z\d+.-]*:/i.test(href);

/**
 * A link inside text. An `href` with a scheme leaves the app: a click is
 * always prevented (no Alt-click download, no navigation) and opens a new
 * window, which main's window-open handler hands to its link opener
 * (`setWindowOpenHandler`, window.ts), so the primitive never reaches
 * main itself. An `href` without one goes nowhere. With an `onClick` beside it,
 * the `href` names something in the app (a file by its path) that the click
 * opens there. An `href` renders an `<a>`, which wraps and is selected as the
 * text around it; without one, `onClick` acts through a `Button` in the same look
 * (`variant="link"`): an `<a>` is only ever a real link.
 */
export function TextLink({
  href,
  onClick,
  title,
  inkAt,
  tabIndex,
  truncate = false,
  row,
  children,
}: {
  /** A URL, opened through main's link opener, which decides whether and how. */
  href?: string;
  onClick?: () => void;
  /** Its tooltip: where it goes, or what it does. */
  title?: TooltipContent;
  /** One of the listed places that keeps its text's ink. */
  inkAt?: InkLinkSite;
  /** -1 takes it out of the Tab order: a link inside a roving container,
   *  reached by Tab only from the container's current item. */
  tabIndex?: number;
  /** An action in a parent that truncates (a commit's subject): a button is
   *  an atomic inline box, so it can't ellipsize as part of its line and
   *  ellipsizes inside itself, as wide as the line allows. A link with an
   *  `href` is inline and needs none. */
  truncate?: boolean;
  /** A roving list's row (`useRovingList`'s `rowProps`): the action is the
   *  row its keys move between, and they replace its own Enter and Space.
   *  For an action only (no `href`). */
  row?: RovingRow;
  children: React.ReactNode;
}) {
  const look = inkAt ? linkBase : linkClass;
  if (href) {
    // A Windows path has a scheme's shape (`C:`).
    const leaves = !onClick && hasScheme(href);
    return (
      <Tooltip content={title}>
        <a
          href={href}
          target={leaves ? '_blank' : undefined}
          rel={leaves ? 'noreferrer' : undefined}
          tabIndex={tabIndex}
          className={look}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onClick?.();
            if (leaves) window.open(href, '_blank', 'noopener');
          }}
          // A middle click would open the app's own address with the path in it.
          onAuxClick={(e) => !leaves && e.preventDefault()}
        >
          {children}
        </a>
      </Tooltip>
    );
  }
  return (
    <Tooltip content={title} hoverOnly={row !== undefined}>
      <Button
        variant="link"
        tabIndex={tabIndex}
        className={cn(
          // An ink site's action keeps its text's ink, as its link does.
          inkAt && 'text-inherit',
          // `overflow: clip`, not `hidden`: a scroll container's baseline is
          // its bottom edge, which lifts it off the line.
          truncate && 'overflow-clip text-ellipsis whitespace-nowrap',
        )}
        onClick={() => onClick?.()}
        {...row}
      >
        {children}
      </Button>
    </Tooltip>
  );
}
