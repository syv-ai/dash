import * as React from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
} from '@renderer/ui/primitives';
import { DialogFooter, dialogSize } from './Dialog';

/** A confirmation with Cancel / confirm buttons, on the `alert-dialog`
 *  primitive: over whatever asked (e.g. task settings), or on its own (an
 *  agent outside Dash asking for access). The confirm button has the focus,
 *  so Enter confirms; Cancel and Escape cancel; a click outside does nothing.
 *  The answer (`onConfirm` / `onCancel`) comes as it is chosen; `onClose`
 *  once its exit has run, to unmount it. `destructive` for a confirm that
 *  throws work away (the button says so; no warning icon, colour is for
 *  agent state). */
export function ConfirmModal({
  title,
  message,
  confirmLabel,
  cancelLabel = 'Cancel',
  destructive = false,
  onConfirm,
  onCancel,
  onClose,
}: {
  /** A short question above the message; omit when the message is one. */
  title?: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  onClose: () => void;
}) {
  const confirmed = React.useRef(false);
  return (
    <AlertDialog onClosing={() => (confirmed.current ? onConfirm() : onCancel())} onClose={onClose}>
      <AlertDialogContent className={dialogSize('sm')}>
        <div className="grid gap-1.5 px-5 pt-5 pb-2">
          {/* The title names the alertdialog, or the message does when there is none. */}
          {title ? (
            <>
              <AlertDialogTitle className="type-title">{title}</AlertDialogTitle>
              <AlertDialogDescription className="type-body">{message}</AlertDialogDescription>
            </>
          ) : (
            <AlertDialogTitle asChild>
              <p className="type-body">{message}</p>
            </AlertDialogTitle>
          )}
        </div>
        <DialogFooter>
          <AlertDialogCancel>
            <Button variant="ghost">{cancelLabel}</Button>
          </AlertDialogCancel>
          <AlertDialogAction onClick={() => (confirmed.current = true)}>
            <Button variant={destructive ? 'destructive' : 'primary'}>{confirmLabel}</Button>
          </AlertDialogAction>
        </DialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
