import * as React from 'react';
import { cn } from '@renderer/lib';
import { focusRing, menuItem } from './styles';

const linkBase = cn(
  'cursor-pointer rounded-sm underline-offset-2 transition-colors hover:underline',
  focusRing,
);

/**
 * The one link look (D191, D272): the `link` colour, no underline until
 * hovered; it inherits size, weight and wrapping. Markdown's links take it
 * too; the only other looks are `InkLinkSite`'s and `linkRow`.
 */
export const linkClass = cn(linkBase, 'text-link');

/** A link that is a whole list row (a PR row): the menu row's look and
 *  hover tint, no underline. Its icons take the ink of what holds them, so
 *  a PR's state icon keeps its colour (D133). */
const linkRow = cn(menuItem, 'hover:bg-hover [&_svg]:text-current', focusRing);

/**
 * The places a link keeps the ink of the text around it, not link blue, and
 * still underlines on hover (D274, user-requested, each by name): the review
 * header's PR title, Files' "n commits ahead, m behind" and the task header's
 * branch. A closed list, not a look: a new place is a logged decision and a
 * new member here.
 */
export type InkLinkSite = 'review-title' | 'sync-text' | 'task-branch';

/**
 * Which look a link takes, one at most: link blue by default, a logged
 * place's ink (`inkAt`, D274), or a whole list row (`row`).
 */
type LinkLook =
  | { inkAt?: undefined; row?: false }
  | {
      /** One of the logged places that keeps its text's ink (D274). */
      inkAt: InkLinkSite;
      row?: false;
    }
  | {
      inkAt?: undefined;
      /** A whole list row, not a link in text (`linkRow`). */
      row: true;
    };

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
  row,
  className,
  children,
}: LinkLook & {
  /** An http(s) URL, opened with the system browser. */
  href?: string;
  onClick?: () => void;
  /** Hover text. */
  title?: string;
  /** Layout only (a row's share of its line, a margin). The look is the
   *  props above; a look class here (a colour, a hover, an underline) is a
   *  review reject. */
  className?: string;
  children: React.ReactNode;
}) {
  const look = cn(row ? linkRow : inkAt ? linkBase : linkClass, className);
  if (href) {
    const web = isWebUrl(href);
    return (
      <a
        href={href}
        target={web ? '_blank' : undefined}
        rel={web ? 'noreferrer' : undefined}
        title={title}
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
      tabIndex={0}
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
