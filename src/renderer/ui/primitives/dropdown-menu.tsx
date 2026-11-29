import * as React from 'react';
import { DropdownMenu as DropdownMenuPrimitive } from 'radix-ui';
import { cn } from '@renderer/lib';
import {
  menuItem,
  menuItemDestructive,
  radixMenuItemStates,
  menuLabel,
  menuSeparator,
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
        {...props}
        {...layer}
      />
    </DropdownMenuPrimitive.Portal>
  );
}

export function DropdownMenuItem({
  variant = 'default',
  tinted = false,
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Item> & {
  /** `destructive`: a row that deletes, in the fail colour. */
  variant?: 'default' | 'destructive';
  /** Its icons take the ink of what holds them, not the icon token, so a
   *  PR's state icon keeps its colour (D133). */
  tinted?: boolean;
}) {
  return (
    <DropdownMenuPrimitive.Item
      className={cn(
        menuItem,
        radixMenuItemStates,
        variant === 'destructive' && menuItemDestructive,
        tinted && '[&_svg]:text-current',
        className,
      )}
      {...props}
    />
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
