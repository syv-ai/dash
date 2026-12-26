import * as React from 'react';
import { Check, ChevronRight } from 'lucide-react';
import { DropdownMenu as DropdownMenuPrimitive } from 'radix-ui';
import { cn } from '@renderer/lib';
import {
  menuItem,
  menuItemDestructive,
  radixMenuItemStates,
  menuLabel,
  menuRadioDetail,
  menuRadioGroup,
  menuSeparator,
  menuSubTrigger,
  menuSurface,
} from './styles';
import { LayerRoot, useLayerContent, useLayerTrigger } from './layer';

/** Click-opened menu (Radix, shadcn API). Shares its surface and rows with
 *  ContextMenu and Select through `styles.ts`. */
export function DropdownMenu(props: React.ComponentProps<typeof DropdownMenuPrimitive.Root>) {
  return (
    <LayerRoot>
      <DropdownMenuPrimitive.Root {...props} />
    </LayerRoot>
  );
}

export function DropdownMenuTrigger({
  ref,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Trigger>) {
  return <DropdownMenuPrimitive.Trigger ref={useLayerTrigger(ref)} {...props} />;
}

export const DropdownMenuGroup = DropdownMenuPrimitive.Group;

export function DropdownMenuContent({
  className,
  sideOffset = 6,
  align = 'start',
  ref,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Content>) {
  const layer = useLayerContent(ref);
  return (
    <DropdownMenuPrimitive.Portal>
      <DropdownMenuPrimitive.Content
        sideOffset={sideOffset}
        align={align}
        className={cn(menuSurface, 'min-w-40', className)}
        onFocus={focusChecked}
        {...props}
        {...layer}
      />
    </DropdownMenuPrimitive.Portal>
  );
}

/** A menu opened by key starts on its radio row that holds, where the group has
 *  scrolled to. Radix answers the menu's own focus by focusing its first row,
 *  or none after a pointer: which it was is known only once that has run. */
function focusChecked({ target, currentTarget: menu }: React.FocusEvent<HTMLElement>) {
  if (target !== menu) return;
  queueMicrotask(() => {
    if (document.activeElement === menu || !menu.contains(document.activeElement)) return;
    menu
      .querySelector<HTMLElement>('[role=menuitemradio][data-state=checked]')
      ?.focus({ preventScroll: true });
  });
}

export function DropdownMenuItem({
  variant = 'default',
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Item> & {
  /** `destructive`: a row that deletes, in the fail colour. */
  variant?: 'default' | 'destructive';
}) {
  return (
    <DropdownMenuPrimitive.Item
      className={cn(
        menuItem,
        radixMenuItemStates,
        variant === 'destructive' && menuItemDestructive,
        className,
      )}
      {...props}
    />
  );
}

/** Rows of which one holds, a tick at its end (`DropdownMenuRadioItem`): a long
 *  list scrolls in a combobox list's height and opens on the row that holds. */
export function DropdownMenuRadioGroup({
  className,
  ...props
}: Omit<React.ComponentProps<typeof DropdownMenuPrimitive.RadioGroup>, 'ref'>) {
  return (
    <DropdownMenuPrimitive.RadioGroup
      ref={showChecked}
      className={cn(menuRadioGroup, className)}
      {...props}
    />
  );
}

/** Scrolls the group alone: `scrollIntoView` would move the page too, as the
 *  menu mounts off-screen before it is placed. */
function showChecked(group: HTMLDivElement | null) {
  const row = group?.querySelector<HTMLElement>('[data-state=checked]');
  if (group && row) group.scrollTop = row.offsetTop - (group.clientHeight - row.offsetHeight) / 2;
}

export function DropdownMenuRadioItem({
  detail,
  className,
  children,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.RadioItem> & {
  /** At the row's end, before the tick (a figure): every row keeps the tick's room, so they line up. */
  detail?: React.ReactNode;
}) {
  return (
    <DropdownMenuPrimitive.RadioItem
      className={cn(menuItem, radixMenuItemStates, 'justify-between', className)}
      {...props}
    >
      <span className="flex min-w-0 items-center gap-2">{children}</span>
      {detail !== undefined && <span className={menuRadioDetail}>{detail}</span>}
      <span className={cn('shrink-0', detail !== undefined && 'w-3.5')}>
        <DropdownMenuPrimitive.ItemIndicator>
          <Check size={14} strokeWidth={1.8} />
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
    </DropdownMenuPrimitive.RadioItem>
  );
}

/** A menu that opens from a row of another: its trigger and content go inside. */
export const DropdownMenuSub = DropdownMenuPrimitive.Sub;

export function DropdownMenuSubTrigger({
  className,
  children,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubTrigger>) {
  return (
    <DropdownMenuPrimitive.SubTrigger
      className={cn(menuItem, radixMenuItemStates, menuSubTrigger, className)}
      {...props}
    >
      {children}
      <ChevronRight size={14} strokeWidth={1.8} />
    </DropdownMenuPrimitive.SubTrigger>
  );
}

export function DropdownMenuSubContent({
  className,
  ref,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubContent>) {
  const layer = useLayerContent(ref);
  return (
    <DropdownMenuPrimitive.Portal>
      <DropdownMenuPrimitive.SubContent
        className={cn(menuSurface, 'min-w-40', className)}
        {...props}
        {...layer}
      />
    </DropdownMenuPrimitive.Portal>
  );
}

export function DropdownMenuLabel({
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Label>) {
  return <DropdownMenuPrimitive.Label className={cn(menuLabel, className)} {...props} />;
}

export function DropdownMenuSeparator({
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Separator>) {
  return <DropdownMenuPrimitive.Separator className={cn(menuSeparator, className)} {...props} />;
}

/** A keyboard hint at a menu row's end. */
export function DropdownMenuShortcut({ className, ...props }: React.ComponentProps<'span'>) {
  return <span className={cn('ml-auto pl-4 text-xs text-ink-3', className)} {...props} />;
}
