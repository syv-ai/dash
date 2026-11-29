import * as React from 'react';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { cn, MOTION_MS, reducedMotion } from '@renderer/lib';
import { useLatest } from '@renderer/ui/hooks';

// Lets nested close buttons (Settings's sidebar X, Skills's header X) run the
// exit instead of calling the parent's onClose directly, which would unmount
// the modal mid-animation.
const ModalCloseContext = React.createContext<(() => void) | undefined>(undefined);

/** Use inside a <Modal>. Returns the animated close fn — asks `canClose`, then
 *  backs out via fade-out and scale-out before `onClose`. Throws outside one. */
export function useModalClose(): () => void {
  const ctx = React.useContext(ModalCloseContext);
  if (!ctx) {
    throw new Error('useModalClose must be called from inside <Modal>');
  }
  return ctx;
}

/** The heading that names the enclosing dialog (DialogHeader's title, Settings' nav title). */
export const DialogTitle = DialogPrimitive.Title;

// The exit runs on `--motion-calm`; past it plus a margin the dialog closes
// even if no `animationend` arrives (a window that wasn't painting).
const EXIT_FALLBACK_MS = MOTION_MS.calm + 200;

/** A field that takes Esc for itself: the diff comment draft, a field whose
 *  suggestion list is open, a shortcut recorder while it records. */
const OWNS_ESCAPE = '[data-diff-comment-input], [data-owns-escape="true"]';

/**
 * The one close path of a dialog or a confirm. Radix's root is controlled and
 * never closes on its own: Esc, an outside press and a close button all reach
 * `requestClose`, which asks `canClose`, then runs the exit (`open` false:
 * `data-state="closed"` and the exit classes) and calls `onClose` when the
 * overlay's exit ends, or at once under reduced motion (a 0s animation's end
 * isn't guaranteed). Focus goes back to what had it when the dialog opened.
 */
export function useDialogClose(onClose: () => void, canClose?: () => boolean) {
  const [open, setOpen] = React.useState(true);
  const latest = useLatest({ onClose, canClose });
  const closed = React.useRef(false);
  // Read while rendering, before an autofocus field inside takes the focus.
  const [opener] = React.useState(() => document.activeElement);
  const finish = React.useCallback(() => {
    if (closed.current) return;
    closed.current = true;
    latest.current.onClose();
  }, [latest]);
  const requestClose = React.useCallback(() => {
    const ask = latest.current.canClose;
    if (ask && !ask()) return;
    if (reducedMotion()) return finish();
    setOpen(false);
    window.setTimeout(finish, EXIT_FALLBACK_MS);
  }, [latest, finish]);
  return {
    open,
    requestClose,
    root: {
      open,
      onOpenChange: (next: boolean) => {
        if (!next) requestClose();
      },
    },
    overlay: {
      onAnimationEnd: (e: React.AnimationEvent) => {
        // Only the overlay's own fade ends the exit, not a child's animation.
        if (!open && e.target === e.currentTarget) finish();
      },
    },
    content: {
      onEscapeKeyDown: (e: KeyboardEvent) => {
        // A keydown can target `document` (no element focused), which has no `closest`.
        const target = e.target instanceof Element ? e.target : null;
        if (target?.closest(OWNS_ESCAPE)) return e.preventDefault();
        // The dialog's Esc goes no further: not to a terminal inside it, nor the keymap.
        e.stopPropagation();
      },
      onCloseAutoFocus: (e: Event) => {
        e.preventDefault();
        if (opener instanceof HTMLElement && opener.isConnected)
          opener.focus({ preventScroll: true });
      },
    },
  };
}

/** The scrim over the app, holding the card. `top` pins the card's top a fixed
 *  offset down (10vh, which with a dialog's 86vh cap still fits the window). */
export function overlayClass(open: boolean, anchor: 'center' | 'top' = 'center') {
  return cn(
    'fixed inset-0 z-50 flex justify-center bg-scrim',
    anchor === 'top' ? 'items-start pt-[10vh]' : 'items-center',
    open ? 'animate-fade-in' : 'animate-fade-out',
  );
}

/** The card. no-drag: Electron applies the titlebar's drag region regardless
 *  of stacking, so without it a tall card's top edge (the diff editor's header
 *  buttons) sits under the drag strip and swallows clicks. */
export function cardClass(open: boolean, className?: string) {
  return cn(
    'titlebar-no-drag relative flex flex-col rounded-2xl bg-dialog text-ink shadow-raised outline-none',
    className,
    open ? 'animate-scale-in' : 'animate-scale-out',
  );
}

interface ModalProps {
  onClose: () => void;
  /** Asked before any close starts (Escape, backdrop, a close button); false
   *  keeps the modal open, e.g. while a review posts. */
  canClose?: () => boolean;
  /** Tailwind sizing for the card. Required — every caller decides its own footprint
   *  so we never silently coerce a small confirm dialog into a Settings-sized panel. */
  size: string;
  /** Card overflow. Default 'hidden'; use 'visible' when internal content (e.g. a
   *  dropdown positioned absolutely from inside the modal) needs to escape the
   *  card's rounded bounds. */
  overflow?: 'hidden' | 'visible';
  /** Where the card sits. `center` (default) centres it; `top` pins its top a
   *  fixed offset down and grows it downward, so a card that grows as you
   *  type (rows appearing under an input) never moves the input. */
  anchor?: 'center' | 'top';
  /** The dialog's name when nothing inside renders a `DialogTitle` (a palette). */
  'aria-label'?: string;
  children: React.ReactNode;
}

/**
 * A modal dialog on Radix Dialog: a popover or select inside takes Esc first
 * (Radix's layers), a confirm over it next, then the dialog. An outside press
 * closes it only when it began on the scrim, so a drag from a panel handle
 * inside that ends outside leaves it open. On open, focus moves to an
 * autofocus field inside, else to the card itself (not its first control,
 * whose tooltip would open and take the first Esc).
 */
export function Modal({
  onClose,
  canClose,
  size,
  overflow = 'hidden',
  anchor = 'center',
  'aria-label': ariaLabel,
  children,
}: ModalProps) {
  const close = useDialogClose(onClose, canClose);
  const overlay = React.useRef<HTMLDivElement>(null);
  return (
    <DialogPrimitive.Root {...close.root}>
      <DialogPrimitive.Portal forceMount>
        <DialogPrimitive.Overlay
          ref={overlay}
          forceMount
          className={overlayClass(close.open, anchor)}
          {...close.overlay}
        >
          <DialogPrimitive.Content
            forceMount
            aria-label={ariaLabel}
            className={cardClass(
              close.open,
              cn(size, overflow === 'visible' ? 'overflow-visible' : 'overflow-hidden'),
            )}
            {...close.content}
            onOpenAutoFocus={(e) => {
              e.preventDefault();
              (e.currentTarget as HTMLElement).focus({ preventScroll: true });
            }}
            onPointerDownOutside={(e) => {
              if (e.detail.originalEvent.target !== overlay.current) e.preventDefault();
            }}
          >
            <ModalCloseContext.Provider value={close.requestClose}>
              {children}
            </ModalCloseContext.Provider>
          </DialogPrimitive.Content>
        </DialogPrimitive.Overlay>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
