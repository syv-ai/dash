import * as React from 'react';
import { AlertDialog as AlertDialogPrimitive } from 'radix-ui';
import { cn } from '@renderer/lib';
import { CARD_CLASS, overlayClass, useDialogClose } from './dialog';

interface AlertDialogState {
  close: ReturnType<typeof useDialogClose>;
  /** The action button, focused on open so Enter takes it. */
  action: React.RefObject<HTMLButtonElement | null>;
}

const AlertDialogContext = React.createContext<AlertDialogState | null>(null);

function useAlertDialog(): AlertDialogState {
  const state = React.useContext(AlertDialogContext);
  if (!state) throw new Error('AlertDialog parts must be inside <AlertDialog>');
  return state;
}

/**
 * A confirm that interrupts to ask, on Radix AlertDialog: it stacks over a
 * dialog, Esc and `AlertDialogCancel` cancel, an outside press does nothing,
 * and the action is focused on open, so Enter takes it. Every way out (the
 * action too) calls `onClosing` as it starts, then runs the dialog's exit and
 * calls `onClose`; the caller tells which way from its action's `onClick`,
 * which runs before `onClosing`.
 */
export function AlertDialog({
  onClosing,
  onClose,
  children,
}: {
  onClosing?: () => void;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const close = useDialogClose({ onClose, onClosing });
  const action = React.useRef<HTMLButtonElement>(null);
  return (
    <AlertDialogPrimitive.Root {...close.root}>
      <AlertDialogContext.Provider value={{ close, action }}>
        {children}
      </AlertDialogContext.Provider>
    </AlertDialogPrimitive.Root>
  );
}

/** The scrim and the card, a confirm's 420 (as `Dialog`'s `sm`), capped to
 *  the window like every dialog; named by `AlertDialogTitle`. */
export function AlertDialogContent({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  const { close, action } = useAlertDialog();
  return (
    <AlertDialogPrimitive.Portal forceMount>
      <AlertDialogPrimitive.Overlay forceMount className={overlayClass()} {...close.overlay}>
        <AlertDialogPrimitive.Content
          forceMount
          className={cn(
            CARD_CLASS,
            'w-105 max-h-(--dialog-max-h) max-w-(--dialog-max-w)',
            className,
          )}
          {...close.content}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            action.current?.focus({ preventScroll: true });
          }}
        >
          {children}
        </AlertDialogPrimitive.Content>
      </AlertDialogPrimitive.Overlay>
    </AlertDialogPrimitive.Portal>
  );
}

export const AlertDialogTitle = AlertDialogPrimitive.Title;
export const AlertDialogDescription = AlertDialogPrimitive.Description;

/** The confirm button (as its child, `asChild`): focused on open; a click closes. */
export function AlertDialogAction(props: React.ComponentProps<typeof AlertDialogPrimitive.Action>) {
  const { action } = useAlertDialog();
  return <AlertDialogPrimitive.Action ref={action} asChild {...props} />;
}

/** The cancel button (as its child, `asChild`). */
export function AlertDialogCancel(props: React.ComponentProps<typeof AlertDialogPrimitive.Cancel>) {
  return <AlertDialogPrimitive.Cancel asChild {...props} />;
}
