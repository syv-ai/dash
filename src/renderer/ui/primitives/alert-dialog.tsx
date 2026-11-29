import * as React from 'react';
import { AlertDialog as AlertDialogPrimitive } from 'radix-ui';
import { cn } from '@renderer/lib';
import { CARD_CLASS, overlayClass, useDialogClose } from './dialog';
import { dialogCap, dialogSm } from './styles';

interface AlertDialogState {
  close: ReturnType<typeof useDialogClose>;
  /** The button focused on open, so Enter takes it: the action, or Cancel
   *  for a confirm whose safe answer is no (`focus`). */
  action: React.RefObject<HTMLButtonElement | null>;
  cancel: React.RefObject<HTMLButtonElement | null>;
  focus: 'action' | 'cancel';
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
 * and the action is focused on open, so Enter takes it (Cancel, with
 * `focus="cancel"`, where a reflexive Enter must not say yes). Every way out (the
 * action too) calls `onClosing` as it starts, then runs the dialog's exit and
 * calls `onClose`; the caller tells which way from its action's `onClick`,
 * which runs before `onClosing`.
 */
export function AlertDialog({
  onClosing,
  onClose,
  focus = 'action',
  children,
}: {
  onClosing?: () => void;
  onClose: () => void;
  /** The button focused on open: the action (default) or Cancel. */
  focus?: 'action' | 'cancel';
  children: React.ReactNode;
}) {
  const close = useDialogClose({ onClose, onClosing });
  const action = React.useRef<HTMLButtonElement>(null);
  const cancel = React.useRef<HTMLButtonElement>(null);
  return (
    <AlertDialogPrimitive.Root {...close.root}>
      <AlertDialogContext.Provider value={{ close, action, cancel, focus }}>
        {children}
      </AlertDialogContext.Provider>
    </AlertDialogPrimitive.Root>
  );
}

/** The scrim and the card, a confirm's width (`dialogSm`, `Dialog`'s `sm`),
 *  capped to the window like every dialog; named by `AlertDialogTitle`. */
export function AlertDialogContent({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  const { close, action, cancel, focus } = useAlertDialog();
  return (
    <AlertDialogPrimitive.Portal forceMount>
      <AlertDialogPrimitive.Overlay forceMount className={overlayClass()} {...close.overlay}>
        <AlertDialogPrimitive.Content
          forceMount
          className={cn(CARD_CLASS, dialogSm, dialogCap, className)}
          {...close.content}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            (focus === 'cancel' ? cancel : action).current?.focus({ preventScroll: true });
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

/** The confirm button (as its child, `asChild`): focused on open, unless
 *  the dialog's `focus` is Cancel; a click closes. */
export function AlertDialogAction(props: React.ComponentProps<typeof AlertDialogPrimitive.Action>) {
  const { action } = useAlertDialog();
  return <AlertDialogPrimitive.Action ref={action} asChild {...props} />;
}

/** The cancel button (as its child, `asChild`): focused on open with the
 *  dialog's `focus="cancel"`. */
export function AlertDialogCancel(props: React.ComponentProps<typeof AlertDialogPrimitive.Cancel>) {
  const { cancel } = useAlertDialog();
  return <AlertDialogPrimitive.Cancel ref={cancel} asChild {...props} />;
}
