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
import { CheckboxField } from '@renderer/ui/components';
import { DialogFooter } from './Dialog';

/** A confirmation with Cancel / confirm buttons, over whatever asked (task
 *  settings) or on its own (an agent outside Dash asking for access). The
 *  answer (`onConfirm` / `onCancel`) comes as it is chosen; `onClose` once its
 *  exit has run, to unmount it. `destructive` for a confirm that throws work
 *  away (no warning icon: colour is for agent state). `focusCancel` puts the
 *  focus on Cancel, for a confirm whose safe answer is no: Enter then cancels. */
export function ConfirmModal({
  title,
  message,
  confirmLabel,
  cancelLabel = 'Cancel',
  destructive = false,
  focusCancel = false,
  checkbox,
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
  /** Cancel has the focus on open, not the confirm button. */
  focusCancel?: boolean;
  /** A checkbox's label, under the message. */
  checkbox?: string;
  onConfirm: (checked: boolean) => void;
  onCancel: (checked: boolean) => void;
  onClose: () => void;
}) {
  const confirmed = React.useRef(false);
  const [checked, setChecked] = React.useState(false);
  return (
    <AlertDialog
      onClosing={() => (confirmed.current ? onConfirm(checked) : onCancel(checked))}
      onClose={onClose}
      focusCancel={focusCancel}
    >
      <AlertDialogContent>
        {/* Whatever it is asked to show (a printed link, a path) breaks
            anywhere, keeps its line breaks and scrolls, so the footer always
            stays in view. */}
        <div className="grid min-h-0 gap-1.5 overflow-y-auto px-5 pt-5 pb-2">
          {/* The title names the alertdialog, or the message does when there is none. */}
          {title ? (
            <>
              <AlertDialogTitle className="type-title wrap-anywhere whitespace-pre-line">
                {title}
              </AlertDialogTitle>
              <AlertDialogDescription className="type-body wrap-anywhere whitespace-pre-line">
                {message}
              </AlertDialogDescription>
            </>
          ) : (
            <AlertDialogTitle asChild>
              <p className="type-body wrap-anywhere whitespace-pre-line">{message}</p>
            </AlertDialogTitle>
          )}
        </div>
        {/* Outside the scroll, so a long message never hides the choice. */}
        {checkbox && (
          <CheckboxField
            className="mx-5 my-2"
            label={checkbox}
            checked={checked}
            onCheckedChange={setChecked}
          />
        )}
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
