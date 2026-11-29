import * as React from 'react';
import { Command as CommandPrimitive } from 'cmdk';
import { Loader2, Search } from 'lucide-react';
import { cn } from '@renderer/lib';
import { menuItem } from './styles';

/**
 * shadcn Command over `cmdk`: the searchable, groupable list behind comboboxes
 * (inside `PopoverContent`) and the ⌘K palette. Transparent itself; the
 * surrounding surface supplies the raised background.
 */
export function Command({ className, ...props }: React.ComponentProps<typeof CommandPrimitive>) {
  return (
    <CommandPrimitive
      // The root takes focus only to steer the list's keys (tabIndex -1): no ring.
      className={cn('flex h-full w-full flex-col overflow-hidden text-ink outline-none', className)}
      {...props}
    />
  );
}

/** The search line over a list (the palette's, a picker popover's), or with
 *  `field` a text field in a form whose list floats under it (`Combobox`): the
 *  text field's fill and focus ring. `loading` turns its search icon into a
 *  spinner. */
export function CommandInput({
  className,
  field = false,
  loading = false,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Input> & { field?: boolean; loading?: boolean }) {
  const Icon = loading ? Loader2 : Search;
  return (
    <div
      className={cn(
        'flex items-center gap-2',
        field
          ? 'h-7.5 rounded-md bg-hover px-2.5 transition-colors focus-within:bg-well focus-within:ring-1 focus-within:ring-line hover:bg-select'
          : 'px-3',
      )}
      cmdk-input-wrapper=""
    >
      <Icon
        size={14}
        strokeWidth={1.8}
        className={cn('shrink-0 text-icon', loading && 'animate-spin')}
      />
      <CommandPrimitive.Input
        className={cn(
          'bg-transparent text-ink outline-none placeholder:text-ink-3 disabled:cursor-not-allowed disabled:opacity-40',
          field ? 'min-w-0 flex-1 text-sm' : 'flex h-10 w-full text-base',
          className,
        )}
        {...props}
      />
    </div>
  );
}

export function CommandList({
  palette,
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.List> & {
  /** The ⌘K palette's list: up to 70% of the window's height with its
   *  input (h-10), not a combobox's short list. */
  palette?: boolean;
}) {
  return (
    <CommandPrimitive.List
      className={cn(
        'scrollbar-thin-hover overflow-y-auto overflow-x-hidden p-1.5',
        palette ? 'max-h-[calc(70vh-(--spacing(10)))]' : 'max-h-65',
        className,
      )}
      {...props}
    />
  );
}

export function CommandEmpty(props: React.ComponentProps<typeof CommandPrimitive.Empty>) {
  return <CommandPrimitive.Empty className="py-6 text-center text-sm text-ink-3" {...props} />;
}

export function CommandGroup({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Group>) {
  return (
    <CommandPrimitive.Group
      className={cn(
        'overflow-hidden text-ink **:[[cmdk-group-heading]]:px-3 **:[[cmdk-group-heading]]:pt-2 **:[[cmdk-group-heading]]:pb-1 **:[[cmdk-group-heading]]:type-subheading',
        className,
      )}
      {...props}
    />
  );
}

/** cmdk marks the active row with data-selected (Radix menus use data-highlighted).
 *  With a `description` the row takes a second, caption line under its label.
 *  An `entry` row lays out several lines of its own (a PR in the PR list):
 *  taller, roomier, top-aligned, and its icons keep the colour they set (a PR
 *  state icon's, D133), so a resting icon in it takes `text-icon` itself. */
export function CommandItem({
  className,
  description,
  entry = false,
  children,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Item> & {
  description?: React.ReactNode;
  entry?: boolean;
}) {
  return (
    <CommandPrimitive.Item
      className={cn(
        menuItem,
        'data-[selected=true]:bg-select data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-40',
        description && 'h-auto flex-col items-stretch gap-0 py-1.5',
        entry && 'h-auto items-start gap-2.5 py-2 [&_svg]:text-current',
        className,
      )}
      {...props}
    >
      {description ? (
        <>
          <span className="flex min-w-0 items-center gap-2">{children}</span>
          <span className="type-caption truncate">{description}</span>
        </>
      ) : (
        children
      )}
    </CommandPrimitive.Item>
  );
}
