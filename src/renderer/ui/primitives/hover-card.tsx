import * as React from 'react';
import { HoverCard as HoverCardPrimitive } from 'radix-ui';
import { cn } from '@renderer/lib';
import { menuSurface } from './styles';

/** Open after a short rest; close a beat after the pointer leaves, unless it
 *  went onto the card. */
const OPEN_DELAY_MS = 220;
const CLOSE_DELAY_MS = 80;

/**
 * A card beside its anchor that opens on hover (or keyboard focus) after a
 * short rest and stays open while the pointer is on it. It never takes focus
 * from the list it hovers over. `children` must take a ref and spread props;
 * `onOpen` runs each time it opens by hover or focus (fetch what it shows). A
 * `footer` stays put under a rule while a long body scrolls. `open` with
 * `onOpenChange` hands its state to the caller (a list's Space showing it).
 */
export function HoverCard({
  children,
  content,
  onOpen,
  open,
  onOpenChange,
  side = 'right',
  footer,
}: {
  children: React.ReactElement;
  content: React.ReactNode;
  onOpen?: () => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  side?: 'right' | 'left' | 'top' | 'bottom';
  footer?: React.ReactNode;
}) {
  return (
    <HoverCardPrimitive.Root
      openDelay={OPEN_DELAY_MS}
      closeDelay={CLOSE_DELAY_MS}
      open={open}
      onOpenChange={(next) => {
        if (next) onOpen?.();
        onOpenChange?.(next);
      }}
    >
      {/* Radix's touchstart preventDefault is a no-op: React listens to touchstart passively, so taps still click. */}
      <HoverCardPrimitive.Trigger asChild>{children}</HoverCardPrimitive.Trigger>
      <HoverCardPrimitive.Portal>
        <HoverCardPrimitive.Content
          side={side}
          align="start"
          sideOffset={10}
          className={cn(menuSurface, 'flex max-h-110 w-105 flex-col p-0')}
        >
          <div
            className={cn(
              'scrollbar-thin-hover flex min-h-0 flex-col gap-2.5 overflow-y-auto p-3.5',
              footer && 'pb-2.5',
            )}
          >
            {content}
          </div>
          {footer && (
            <div className="mx-3.5 shrink-0 border-t border-line pt-1.5 pb-3.5">{footer}</div>
          )}
        </HoverCardPrimitive.Content>
      </HoverCardPrimitive.Portal>
    </HoverCardPrimitive.Root>
  );
}
