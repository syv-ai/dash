import * as React from 'react';
import { Command as CommandPrimitive } from 'cmdk';
import { Loader2, Search } from 'lucide-react';
import { cn } from '@renderer/lib';
import { useInModal } from './dialog';
import { fieldSurfaceWithin, menuItem } from './styles';

/**
 * shadcn Command over `cmdk`: the searchable, groupable list behind comboboxes
 * (inside `PopoverContent`) and the ⌘K palette. Transparent itself; the
 * surrounding surface supplies the raised background. `autoFocus`: a list
 * with no input takes focus as it opens, so its keys steer it; inside a
 * `Modal` the modal gives it, elsewhere (a popover) it takes it as it mounts.
 */
export function Command({
  className,
  autoFocus = false,
  ref,
  ...props
}: React.ComponentProps<typeof CommandPrimitive> & { autoFocus?: boolean }) {
  const inModal = useInModal();
  const setRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      if (autoFocus && !inModal) node?.focus({ preventScroll: true });
      if (typeof ref === 'function') ref(node);
      else if (ref) ref.current = node;
    },
    [autoFocus, inModal, ref],
  );
  return (
    <CommandPrimitive
      ref={setRef}
      data-autofocus={autoFocus && inModal ? '' : undefined}
      // The root takes focus only to steer the list's keys (tabIndex -1): no ring.
      className={cn('flex h-full w-full flex-col overflow-hidden text-ink outline-none', className)}
      {...props}
    />
  );
}

/** cmdk's input says its list is always shown, and names the list and the
 *  active row; these attributes are taken off while a floating list is closed. */
const LIST_ATTRS = ['aria-controls', 'aria-activedescendant'] as const;

/** The search line over a list, or with `field` a text field in a form whose
 *  list floats under it (`Combobox`). `expanded` says whether a floating list
 *  is shown (cmdk writes `aria-expanded="true"` whatever it is); leave it out
 *  where the list always is. */
export function CommandInput({
  className,
  field = false,
  loading = false,
  expanded,
  ref,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Input> & {
  field?: boolean;
  loading?: boolean;
  expanded?: boolean;
}) {
  const input = React.useRef<HTMLInputElement | null>(null);
  // Which list attributes cmdk wrote, kept while the list is closed.
  const hidden = React.useRef<Partial<Record<(typeof LIST_ATTRS)[number], string>>>({});
  const setRef = React.useCallback(
    (node: HTMLInputElement | null) => {
      input.current = node;
      if (typeof ref === 'function') ref(node);
      else if (ref) ref.current = node;
    },
    [ref],
  );
  // After cmdk's attributes are written, before paint.
  React.useLayoutEffect(() => {
    const el = input.current;
    if (!el || expanded === undefined) return;
    el.setAttribute('aria-expanded', String(expanded));
    for (const name of LIST_ATTRS) {
      if (!expanded) {
        const value = el.getAttribute(name);
        if (value !== null) hidden.current[name] = value;
        el.removeAttribute(name);
      } else if (!el.hasAttribute(name) && hidden.current[name] !== undefined) {
        // React writes an attribute only when its value changes: put back what it wrote.
        el.setAttribute(name, hidden.current[name]);
      }
    }
  }, [expanded]);
  const Icon = loading ? Loader2 : Search;
  return (
    <div
      className={cn('flex items-center gap-2', field ? ['h-7.5', fieldSurfaceWithin] : 'px-3')}
      cmdk-input-wrapper=""
    >
      <Icon
        size={14}
        strokeWidth={1.8}
        className={cn('shrink-0 text-icon', loading && 'animate-spin')}
      />
      <CommandPrimitive.Input
        ref={setRef}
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
      // cmdk makes the list focusable (tabIndex -1), so a press inside takes it: no ring.
      className={cn(
        'scrollbar-thin-hover overflow-y-auto overflow-x-hidden p-1.5 outline-none',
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
 *  An `entry` row lays out several lines of its own (an issue in the picker):
 *  taller, roomier, top-aligned. `destructive`: a row that deletes, as a
 *  menu's (`menuItemDestructive`, its highlight cmdk's). `dimmed`: a row
 *  whose work is done (a sent note), in full ink only while active. `nudge`:
 *  each new value shakes the row once, sideways (a disabled row's key
 *  pressed); 0 never does. */
export function CommandItem({
  className,
  description,
  entry = false,
  variant = 'default',
  dimmed = false,
  nudge = 0,
  ref,
  children,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Item> & {
  description?: React.ReactNode;
  entry?: boolean;
  variant?: 'default' | 'destructive';
  dimmed?: boolean;
  nudge?: number;
}) {
  const row = React.useRef<HTMLDivElement | null>(null);
  const setRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      row.current = node;
      if (typeof ref === 'function') ref(node);
      else if (ref) ref.current = node;
    },
    [ref],
  );
  React.useEffect(() => {
    const el = row.current;
    if (!el || nudge === 0) return;
    // A press while it plays starts it over: off, a reflow, on again.
    el.removeAttribute('data-nudge');
    void el.offsetWidth;
    el.setAttribute('data-nudge', '');
  }, [nudge]);
  return (
    <CommandPrimitive.Item
      ref={setRef}
      onAnimationEnd={(e) => {
        if (e.target === e.currentTarget) e.currentTarget.removeAttribute('data-nudge');
      }}
      className={cn(
        menuItem,
        'data-[selected=true]:bg-select data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-40 data-nudge:animate-nudge',
        variant === 'destructive' &&
          'text-state-fail [&_svg]:text-state-fail data-[selected=true]:bg-state-fail/10',
        dimmed && 'text-ink-3 data-[selected=true]:text-ink',
        description && 'h-auto flex-col items-stretch gap-0 py-1.5',
        entry && 'h-auto items-start gap-2.5 py-2',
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
