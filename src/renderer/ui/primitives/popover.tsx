import * as React from 'react';
import { Popover as PopoverPrimitive } from 'radix-ui';
import { cn } from '@renderer/lib';
import { menuSurface } from './styles';
import { LayerRoot, useLayerContent, useLayerTrigger } from './layer';

export function Popover(props: React.ComponentProps<typeof PopoverPrimitive.Root>) {
  return (
    <LayerRoot>
      <PopoverPrimitive.Root {...props} />
    </LayerRoot>
  );
}

export function PopoverTrigger({
  ref,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Trigger>) {
  return <PopoverPrimitive.Trigger ref={useLayerTrigger(ref)} {...props} />;
}

export const PopoverAnchor = PopoverPrimitive.Anchor;

type ContentProps = React.ComponentProps<typeof PopoverPrimitive.Content> & {
  /** Portal target. Defaults to body. Pass a positioned, overflow-hidden
   *  element to clip the popover inside it (useful for scrollable surfaces
   *  like an editor pane). */
  container?: HTMLElement | null;
  /** `menu`: the menu surface (raised). `panel`: a read-out (the system
   *  health popover) on the dialog's deeper tone, so an inset `dialog-well`
   *  inside it sinks like an instrument and the figures sit on dark. */
  surface?: 'menu' | 'panel';
};

/** A floating panel on the menu surface, unpadded: the content sets its own. */
export function PopoverContent({
  className,
  surface = 'menu',
  sideOffset = 8,
  align = 'start',
  container,
  ref,
  ...props
}: ContentProps) {
  const layer = useLayerContent(ref);
  return (
    <PopoverPrimitive.Portal container={container ?? undefined}>
      <PopoverPrimitive.Content
        sideOffset={sideOffset}
        align={align}
        className={cn(menuSurface, 'p-0', surface === 'panel' && 'bg-dialog', className)}
        {...props}
        {...layer}
      />
    </PopoverPrimitive.Portal>
  );
}

export function PopoverArrow({
  width = 14,
  height = 8,
  className,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Arrow>) {
  return (
    <PopoverPrimitive.Arrow
      width={width}
      height={height}
      className={cn('fill-raised', className)}
      {...props}
    />
  );
}
