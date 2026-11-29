import type * as React from 'react';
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

/**
 * The confirm for a delete that can take more with it (a task, a project):
 * the title and what goes (`subject`) in the header, what else is lost
 * (`losses`), a checkbox per optional extra, and Cancel / a red Delete.
 * While `busy` (the delete runs) Delete says so and nothing else answers:
 * the buttons and options are off, and Esc and a click outside are ignored.
 * The caller holds the options' state and `busy`, and unmounts the dialog
 * when the delete is done.
 */
export function DeleteDialog({
  title,
  subject,
  losses,
  options = [],
  busy,
  onConfirm,
  onClose,
}: {
  /** The question: "Delete task?". */
  title: string;
  /** What the delete removes (its name), under the title. */
  subject: string;
  /** What else goes with it, or must be known first (a protected task's note). */
  losses?: React.ReactNode;
  options?: readonly DeleteOption[];
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog size="sm" onClose={onClose} canClose={() => !busy}>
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
      <DeleteFooter busy={busy} onConfirm={onConfirm} />
    </Dialog>
  );
}

/** Cancel (through the dialog's animated close) and Delete. */
function DeleteFooter({ busy, onConfirm }: { busy: boolean; onConfirm: () => void }) {
  const close = useModalClose();
  return (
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
  );
}
