import type * as React from 'react';
import { DialogClose, DialogTitleLine } from '@renderer/ui/blocks';
import { ListRow } from '@renderer/ui/components';
import { type TooltipContent, useModalTitleId } from '@renderer/ui/primitives';

export interface NavDialogItem<T extends string> {
  id: T;
  label: string;
  icon: React.ReactNode;
  /** After the label, never truncated (an "update ready" dot). */
  badge?: React.ReactNode;
}

/**
 * A dialog with a nav column (Settings): the column is `dialog-well`, sunk one step
 * from the card and set apart by tone, as the main view's sidebars are; the
 * title sits at its top, then grouped `ListRow`s (the current one on the
 * select tint). The content column titles the current section and scrolls,
 * its text capped at a readable width. Use inside `<Dialog size="nav">`.
 */
export function NavDialogLayout<T extends string>({
  title,
  groups,
  value,
  onChange,
  heading,
  hint,
  actions,
  navFooter,
  children,
}: {
  title: string;
  groups: Array<{ label: string; items: Array<NavDialogItem<T>> }>;
  value: T;
  onChange: (id: T) => void;
  /** The current section's name. */
  heading: React.ReactNode;
  /** What the section holds, behind an ⓘ beside its name. */
  hint?: TooltipContent;
  /** The section's own actions, before the close button (Reset all). */
  actions?: React.ReactNode;
  /** Pinned under the nav (a version). */
  navFooter?: React.ReactNode;
  children: React.ReactNode;
}) {
  const titleId = useModalTitleId();
  return (
    <div className="flex min-h-0 flex-1">
      <nav aria-label={title} className="flex w-52 shrink-0 flex-col bg-dialog-well">
        <h2 id={titleId} className="type-title px-5 pt-5 pb-3">
          {title}
        </h2>
        <div className="scrollbar-thin-hover grid min-h-0 flex-1 content-start gap-4 overflow-y-auto px-2.5 pb-3">
          {groups.map((group) => (
            <div key={group.label} className="grid gap-0.5">
              <h3 className="type-subheading px-2.5 pt-1 pb-1">{group.label}</h3>
              {group.items.map((item) => (
                <ListRow
                  key={item.id}
                  size="sm"
                  selected={item.id === value}
                  leading={item.icon}
                  badges={item.badge}
                  onClick={() => onChange(item.id)}
                >
                  {item.label}
                </ListRow>
              ))}
            </div>
          ))}
        </div>
        {navFooter && <div className="type-caption px-5 py-3 tabular-nums">{navFooter}</div>}
      </nav>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex shrink-0 items-start gap-3 pt-4 pr-3 pb-2 pl-8">
          <div className="min-w-0 flex-1 pt-1">
            <DialogTitleLine title={heading} hint={hint} />
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {actions}
            <DialogClose />
          </div>
        </header>
        {/* Keyed so a section change starts at the top and fades in. */}
        <div
          key={value}
          className="scrollbar-thin-hover min-h-0 flex-1 overflow-y-auto px-8 pt-3 pb-8"
        >
          <div className="grid max-w-150 animate-fade-in gap-5">{children}</div>
        </div>
      </div>
    </div>
  );
}
