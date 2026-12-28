import * as React from 'react';

/** What something is, at a glance (shadcn's Item): its icon, its title with what is said of it below, and what stands at the end. */
export function Item({ children }: { children: React.ReactNode }) {
  return <div className="flex w-full shrink-0 items-start gap-2">{children}</div>;
}

/** The icon, in line with the title's first line. */
export function ItemMedia({ children }: { children: React.ReactNode }) {
  return <div className="flex h-lh shrink-0 items-center type-heading">{children}</div>;
}

export function ItemContent({ children }: { children: React.ReactNode }) {
  return <div className="flex min-w-0 flex-1 flex-col gap-1">{children}</div>;
}

/** The title, a heading; it may take several lines. */
export function ItemTitle({ children }: { children: React.ReactNode }) {
  return <h3 className="type-heading whitespace-pre-line wrap-anywhere">{children}</h3>;
}

export function ItemDescription({ children }: { children: React.ReactNode }) {
  return <p className="type-caption wrap-anywhere select-text">{children}</p>;
}

/** What stands at the end of the title's line. */
export function ItemActions({ children }: { children: React.ReactNode }) {
  return <div className="flex h-lh shrink-0 items-center gap-2 type-heading">{children}</div>;
}
