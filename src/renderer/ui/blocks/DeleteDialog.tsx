import { useState, type ReactNode } from 'react';
import { Loader2, Trash2 } from 'lucide-react';
import { CheckboxField } from '@renderer/ui/components';
import { Button, useModalClose } from '@renderer/ui/primitives';
import { Dialog, DialogBody, DialogFooter, DialogHeader } from './Dialog';

/** One more thing a delete can take with it, as a checkbox: "Delete the
 *  local branch" and its `note` (the branch, a count) in the quiet ink. */
export interface DeleteOption {
  label: string;
  note?: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}

interface DeleteContentProps {
  /** The question: "Delete task?". */
  title: string;
  /** What the delete removes (its name), under the title. */
  subject: string;
  /** What else goes with it, or must be known first (a protected task's note). */
  losses?: ReactNode;
  options?: readonly DeleteOption[];
}

/**
 * The confirm for a delete that can take more with it (a task, a project):
 * the title and what goes (`subject`) in the header, what else is lost
 * (`losses`), a checkbox per optional extra, and Cancel / a red Delete.
 * While the delete runs (`onConfirm`'s promise) Delete says so and nothing
 * else answers: the buttons and options are off, and Esc and a click outside
 * are ignored. The caller holds the options' state and unmounts the dialog
 * when the delete is done; a delete that fails leaves it open again.
 */
export function DeleteDialog({
  onConfirm,
  onClose,
  ...content
}: DeleteContentProps & {
  /** The delete. A failure it expects it reports itself (a toast) and resolves. */
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog size="sm" onClose={onClose} canClose={() => !busy}>
      <DeleteDialogContent
        {...content}
        busy={busy}
        onConfirm={() => void runDelete(onConfirm, setBusy)}
      />
    </Dialog>
  );
}

/**
 * Runs the delete with `busy` on until it settles. A rejection it did not
 * expect goes to the DOM's `window.reportError`, which fires the window's
 * `error` event as an uncaught error would; platform's `installErrorReporting`
 * forwards that to telemetry. Never an unhandled rejection. Exported for its
 * test.
 */
export async function runDelete(
  remove: () => Promise<void>,
  setBusy: (busy: boolean) => void,
): Promise<void> {
  setBusy(true);
  try {
    await remove();
  } catch (error) {
    window.reportError(error);
  } finally {
    setBusy(false);
  }
}

/** The dialog's header, options and buttons for a given `busy`; exported for
 *  its markup test (a static render can't run the delete). */
export function DeleteDialogContent({
  title,
  subject,
  losses,
  options = [],
  busy,
  onConfirm,
}: DeleteContentProps & { busy: boolean; onConfirm: () => void }) {
  const close = useModalClose();
  return (
    <>
      <DialogHeader title={title} description={subject} closeDisabled={busy} />
      <DialogBody>
        {losses && <div className="type-body grid gap-2.5">{losses}</div>}
        {options.length > 0 && (
          <div className="grid gap-2.5">
            {options.map((option) => (
              <CheckboxField
                key={option.label}
                checked={option.checked}
                onCheckedChange={option.onCheckedChange}
                disabled={busy}
                label={
                  <>
                    {option.label}
                    {option.note && (
                      <>
                        {' '}
                        <span className="text-ink-3">{option.note}</span>
                      </>
                    )}
                  </>
                }
              />
            ))}
          </div>
        )}
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={close} disabled={busy}>
          Cancel
        </Button>
        <Button variant="destructive" onClick={onConfirm} disabled={busy}>
          {busy ? (
            <Loader2 size={14} strokeWidth={1.8} className="motion-safe:animate-spin" />
          ) : (
            <Trash2 size={14} strokeWidth={1.8} />
          )}
          {busy ? 'Deleting…' : 'Delete'}
        </Button>
      </DialogFooter>
    </>
  );
}
