import * as React from 'react';
import { X } from 'lucide-react';
import { cn } from '@renderer/lib';
import { IconButton, InfoTip } from '@renderer/ui/components';
import { DialogTitle, dialogCap, dialogSm, Modal, useModalClose } from '@renderer/ui/primitives';
import type { TooltipContent } from '@renderer/ui/primitives';

/**
 * The dialog pattern, built on `Modal` (which keeps the overlay, the one
 * close path with `canClose`, and the close animation). A dialog is a
 * header, a body that scrolls, and, when it commits something, a footer:
 *
 *   <Dialog size="md" onClose={…}>
 *     <DialogHeader title="Project settings" description="…" />
 *     <DialogBody>…FormSection / Field / SettingRow…</DialogBody>
 *     <DialogFooter><Button variant="ghost">Cancel</Button><Button>Save</Button></DialogFooter>
 *   </Dialog>
 *
 * The card is `dialog`, a step under `raised`, so menus and tooltips over it
 * lift off. Explanations sit behind an ⓘ (`hint`), not in captions. A dialog
 * that applies changes live has no footer.
 */

const SIZES = {
  /** 420: confirms, deletes. */
  sm: dialogSm,
  /** 480: small forms (project and task settings). */
  md: 'w-120',
  /** 640: wizards. */
  lg: 'w-160',
  /** 760: new task, review sheets. */
  xl: 'w-190',
  /** 760 tall and as wide as its content, capped to the window as every size
   *  is: a nav column plus a section of fixed width (`NavDialogLayout`), a
   *  fixed height so switching pages never resizes it. */
  nav: 'h-190',
  /** 960 × 760: two panes side by side (Finish review), a fixed height so its
   *  panes never resize it. */
  wide: 'w-240 h-190',
  /** 760 × 680: a showcase with a drawing over its text (What's new), tall
   *  enough that a short note doesn't shrink it. */
  showcase: 'w-190 h-170',
  /** All the window gives: a picture to look around in (a diagram). */
  page: 'w-(--dialog-max-w) h-(--dialog-max-h)',
} as const;

export type DialogSize = keyof typeof SIZES;

function dialogSize(size: DialogSize): string {
  return cn(dialogCap, SIZES[size]);
}

export function Dialog({
  size = 'md',
  onClose,
  canClose,
  overflow,
  anchor,
  children,
}: {
  size?: DialogSize;
  onClose: () => void;
  canClose?: () => boolean;
  overflow?: 'hidden' | 'visible';
  /** `top` for a dialog that grows as you fill it in (see `Modal`). */
  anchor?: 'center' | 'top';
  children: React.ReactNode;
}) {
  return (
    <Modal
      onClose={onClose}
      canClose={canClose}
      overflow={overflow}
      anchor={anchor}
      size={dialogSize(size)}
    >
      {children}
    </Modal>
  );
}

/** The close ✕; animated through the enclosing Modal. */
export function DialogClose({ disabled }: { disabled?: boolean }) {
  const close = useModalClose();
  return (
    <IconButton title="Close" onClick={close} disabled={disabled}>
      <X size={14} strokeWidth={1.8} />
    </IconButton>
  );
}

/** The dialog's title line, its icon actions and the close button. */
export function DialogHeader({
  title,
  hint,
  description,
  actions,
  closeDisabled,
  divided = false,
}: {
  title: React.ReactNode;
  /** What the dialog is for, behind an ⓘ beside the title. */
  hint?: TooltipContent;
  /** What it acts on (a path, a name); explanations go in `hint`. */
  description?: React.ReactNode;
  /** Icon buttons before the close button. */
  actions?: React.ReactNode;
  /** While something runs that closing would cut short (a create). */
  closeDisabled?: boolean;
  /** A rule under the header, for a body that scrolls under it. */
  divided?: boolean;
}) {
  return (
    <header
      className={cn(
        'flex shrink-0 items-start gap-3 pt-4 pr-3 pb-3 pl-5',
        divided && 'border-b border-line',
      )}
    >
      <div className="grid min-w-0 flex-1 gap-0.5 pt-1">
        <DialogTitleLine names title={title} hint={hint} />
        {description && <p className="type-caption truncate">{description}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {actions}
        <DialogClose disabled={closeDisabled} />
      </div>
    </header>
  );
}

/** A dialog or section title with its ⓘ. */
export function DialogTitleLine({
  names = false,
  title,
  hint,
}: {
  /** This title names the dialog (a `DialogTitle`). */
  names?: boolean;
  title: React.ReactNode;
  hint?: TooltipContent;
}) {
  const Heading = names ? DialogTitle : 'h2';
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <Heading className="type-title truncate">{title}</Heading>
      {hint && <InfoTip content={hint} side="bottom" />}
    </div>
  );
}

/** The scrolling middle. */
export function DialogBody({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      className={cn(
        'scrollbar-thin-hover grid min-h-0 flex-1 grid-cols-1 content-start gap-5 overflow-y-auto px-5 pt-1 pb-5',
        className,
      )}
      {...props}
    />
  );
}

/**
 * The actions: end-aligned, the secondary (`ghost` Cancel) first and the one
 * `primary` last; `start` holds a left-hand action (Back, Stop waiting) and
 * `status` a line above them (an error).
 */
export function DialogFooter({
  start,
  status,
  divided = false,
  children,
}: {
  start?: React.ReactNode;
  status?: React.ReactNode;
  /** A rule above the footer, for a body that scrolls under it. */
  divided?: boolean;
  children: React.ReactNode;
}) {
  return (
    <footer className={cn('grid shrink-0 gap-2 px-5 pt-3 pb-4', divided && 'border-t border-line')}>
      {status}
      <div className="flex items-center justify-end gap-2">
        {start && <div className="mr-auto flex items-center gap-2">{start}</div>}
        {children}
      </div>
    </footer>
  );
}
