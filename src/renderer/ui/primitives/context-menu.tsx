import * as React from 'react';
import { ContextMenu as ContextMenuPrimitive } from 'radix-ui';
import { Check, ChevronRight, type LucideIcon } from 'lucide-react';
import { cn } from '@renderer/lib';
import { useDomEvent } from '@renderer/ui/hooks';
import { Kbd } from './kbd';
import {
  menuItem,
  menuItemDestructive,
  radixMenuItemStates,
  menuRadioDetail,
  menuRadioGroup,
  menuSeparator,
  menuSubTrigger,
  menuSurface,
} from './styles';
import { LayerRoot, useLayerContent } from './layer';

/** Dash's right-click menu on Radix, DropdownMenu's surface and rows. It
 *  stacks above modals (z-70) since rows inside dialogs use it. */
export function ContextMenu(props: React.ComponentProps<typeof ContextMenuPrimitive.Root>) {
  // Its own root, so a menu inside a popover doesn't take the popover's trigger.
  return (
    <LayerRoot>
      <ContextMenuPrimitive.Root {...props} />
    </LayerRoot>
  );
}

/** The context-menu key, or Shift+F10 (the platforms' keyboard "right-click"). */
function isMenuKey(e: KeyboardEvent): boolean {
  return e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10');
}

/** Opens the menu from the keyboard: a `contextmenu` at the trigger's
 *  bottom-left, which Radix takes as a right-click there. Only when the
 *  trigger itself has focus, so an editor inside it keeps its own keys. */
function openFromKeyboard(e: KeyboardEvent) {
  const el = e.currentTarget as HTMLElement;
  if (e.defaultPrevented || e.target !== el || !isMenuKey(e)) return;
  e.preventDefault();
  const r = el.getBoundingClientRect();
  el.dispatchEvent(
    new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: r.left + 8,
      clientY: r.bottom,
    }),
  );
}

export const ContextMenuTrigger = React.forwardRef<
  HTMLSpanElement,
  React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.Trigger>
>(function ContextMenuTrigger(props, forwardedRef) {
  // A native listener, not an `onKeyDown` prop: with `asChild`, a child that
  // sets its own onKeyDown after spreading props (Tab, TreeRow) would drop it.
  const [node, setNode] = React.useState<HTMLSpanElement | null>(null);
  const ref = React.useCallback(
    (el: HTMLSpanElement | null) => {
      setNode(el);
      if (typeof forwardedRef === 'function') forwardedRef(el);
      else if (forwardedRef) forwardedRef.current = el;
    },
    [forwardedRef],
  );
  useDomEvent(node, 'keydown', openFromKeyboard);
  return <ContextMenuPrimitive.Trigger ref={ref} {...props} />;
});

export function ContextMenuContent({
  className,
  onEscapeKeyDown,
  ref,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Content>) {
  // No trigger registers (the area isn't what Radix gives the focus back to:
  // that is what had it), so the opener is what has the focus.
  const layer = useLayerContent(ref);
  return (
    <ContextMenuPrimitive.Portal>
      <ContextMenuPrimitive.Content
        className={cn(menuSurface, 'z-[70] min-w-40', className)}
        // The Escape that closes the menu ends there. Radix sees it first (a
        // document capture listener), so stopping it keeps it from the
        // window's shortcuts, where it would also close what the menu sits in.
        onEscapeKeyDown={(e) => {
          onEscapeKeyDown?.(e);
          e.stopPropagation();
        }}
        {...props}
        {...layer}
      />
    </ContextMenuPrimitive.Portal>
  );
}

export function ContextMenuItem({
  variant = 'default',
  className,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Item> & {
  /** `destructive`: a row that deletes, in the fail colour. */
  variant?: 'default' | 'destructive';
}) {
  return (
    <ContextMenuPrimitive.Item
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

/** Rows of which one holds, a tick at its end: DropdownMenu's. */
export function ContextMenuRadioGroup({
  className,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.RadioGroup>) {
  return <ContextMenuPrimitive.RadioGroup className={cn(menuRadioGroup, className)} {...props} />;
}

export function ContextMenuRadioItem({
  detail,
  className,
  children,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.RadioItem> & {
  /** At the row's end, before the tick's room. */
  detail?: React.ReactNode;
}) {
  return (
    <ContextMenuPrimitive.RadioItem
      className={cn(menuItem, radixMenuItemStates, 'justify-between', className)}
      {...props}
    >
      <span className="flex min-w-0 items-center gap-2">{children}</span>
      {detail !== undefined && <span className={menuRadioDetail}>{detail}</span>}
      <span className={cn('shrink-0', detail !== undefined && 'w-3.5')}>
        <ContextMenuPrimitive.ItemIndicator>
          <Check size={14} strokeWidth={1.8} />
        </ContextMenuPrimitive.ItemIndicator>
      </span>
    </ContextMenuPrimitive.RadioItem>
  );
}

/** A menu that opens from a row of another: its trigger and content go inside. */
export const ContextMenuSub = ContextMenuPrimitive.Sub;

export function ContextMenuSubTrigger({
  className,
  children,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.SubTrigger>) {
  return (
    <ContextMenuPrimitive.SubTrigger
      className={cn(menuItem, radixMenuItemStates, menuSubTrigger, className)}
      {...props}
    >
      {children}
      <ChevronRight size={14} strokeWidth={1.8} />
    </ContextMenuPrimitive.SubTrigger>
  );
}

export function ContextMenuSubContent({
  className,
  ref,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.SubContent>) {
  const layer = useLayerContent(ref);
  return (
    <ContextMenuPrimitive.Portal>
      <ContextMenuPrimitive.SubContent
        className={cn(menuSurface, 'z-[70] min-w-40', className)}
        {...props}
        {...layer}
      />
    </ContextMenuPrimitive.Portal>
  );
}

export function ContextMenuSeparator({
  className,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Separator>) {
  return <ContextMenuPrimitive.Separator className={cn(menuSeparator, className)} {...props} />;
}

/** A keyboard hint at a row's end. */
export function ContextMenuShortcut({ className, ...props }: React.ComponentProps<typeof Kbd>) {
  return <Kbd className={cn('ml-auto', className)} {...props} />;
}

/** One row of a declared menu. */
export interface ContextMenuAction {
  label: string;
  /** A lucide icon (drawn at 14px), or a ready element (a brand mark). */
  icon?: LucideIcon | React.ReactElement;
  /** Shown at the row's end (the row doesn't bind it). */
  shortcut?: string;
  onSelect: () => void;
  destructive?: boolean;
  disabled?: boolean;
}

/** A row, a separator, or nothing (a falsy entry drops out, for rows that
 *  only sometimes apply). */
export type ContextMenuEntry = ContextMenuAction | 'separator' | false | null | undefined;

/** A menu's rows declared as data: `<ContextMenuItems items={[…]} />`.
 *  When some rows have an icon, the rest keep its slot so labels line up. */
export function ContextMenuItems({ items }: { items: readonly ContextMenuEntry[] }) {
  const iconSlot = items.some((item) => item && item !== 'separator' && item.icon);
  return (
    <>
      {items.map((item, i) => {
        if (!item) return null;
        if (item === 'separator') return <ContextMenuSeparator key={`separator-${i}`} />;
        const { icon: Icon } = item;
        return (
          <ContextMenuItem
            key={item.label}
            variant={item.destructive ? 'destructive' : 'default'}
            disabled={item.disabled}
            onSelect={item.onSelect}
          >
            {React.isValidElement(Icon) ? (
              Icon
            ) : Icon ? (
              <Icon size={14} strokeWidth={1.8} />
            ) : (
              iconSlot && <span aria-hidden className="size-3.5 shrink-0" />
            )}
            {item.label}
            {item.shortcut && <ContextMenuShortcut>{item.shortcut}</ContextMenuShortcut>}
          </ContextMenuItem>
        );
      })}
    </>
  );
}
