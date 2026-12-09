import * as React from 'react';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { cn, MOTION_MS, reducedMotion } from '@renderer/lib';
import { useLatest } from '@renderer/ui/hooks';
import { escapeAbove, handOver, LAYER_ATTR, openerOf, openLayer } from './layer';

// Lets nested close buttons (Settings's sidebar X, Skills's header X) run the
// exit instead of calling the parent's onClose directly, which would unmount
// the modal mid-animation.
const ModalCloseContext = React.createContext<
  { close: () => void; leave: (then: () => void) => void } | undefined
>(undefined);

function useModalContext() {
  const ctx = React.useContext(ModalCloseContext);
  if (!ctx) {
    throw new Error('useModalClose must be called from inside <Modal>');
  }
  return ctx;
}

/** Whether this renders inside a <Modal>, whose opening focuses an
 *  `[data-autofocus]` element in it through Radix's focus trap. */
export function useInModal(): boolean {
  return React.useContext(ModalCloseContext) !== undefined;
}

/** Use inside a <Modal>. Returns the animated close fn — asks `canClose`, then
 *  backs out via fade-out and scale-out before `onClose`. Throws outside one. */
export function useModalClose(): () => void {
  return useModalContext().close;
}

/** Use inside a <Modal>. Closes it as `useModalClose` does, but hands focus
 *  back to its opener at once, not after the exit, then runs `then` (a
 *  palette's command, which acts where focus was and may move it on). */
export function useModalLeave(): (then: () => void) => void {
  return useModalContext().leave;
}

/** The heading that names the enclosing dialog (DialogHeader's title, Settings' nav title). */
export const DialogTitle = DialogPrimitive.Title;

/** What the enclosing dialog says, announced with its title on open (What's new's summary). */
export const DialogDescription = DialogPrimitive.Description;

// The exit runs on `--motion-calm`; past it plus a margin the dialog closes
// even if no `animationend` arrives (a window that wasn't painting).
const EXIT_FALLBACK_MS = MOTION_MS.calm + 200;

/** A field that takes Esc for itself: the diff comment draft, a field whose
 *  suggestion list is open. (A shortcut recorder stops every key before
 *  Radix hears it; see KeybindingsTab.) */
const OWNS_ESCAPE = '[data-diff-comment-input], [data-owns-escape="true"]';

/**
 * The one close path of a dialog or a confirm. Radix's root is controlled and
 * never closes on its own: Esc, an outside press and a close button all reach
 * `requestClose`, which asks `canClose`, then calls `onClosing` and runs the
 * exit, and calls `onClose` when the overlay's exit ends, or at once under
 * reduced motion (a 0s animation's end isn't guaranteed). A close asked for
 * while one runs is ignored, and an unmount mid-exit calls nothing. Esc is the
 * top layer's from the commit that mounts it, a render before Radix's
 * (`escapeAbove`).
 *
 * Focus goes back to the opener: what had it as the dialog opened, or, when
 * that sat in a menu, a popover or a closing dialog, that layer's opener
 * (`openerOf`). The menu can't give it back itself: it focuses its trigger
 * once its exit ends, while the dialog's focus trap is up, which pulls the
 * focus straight back in. From its close on, the dialog hands over to its
 * opener too, so a dialog opened while it fades returns there, and so does it
 * when it unmounts unclosed (a confirm replaced by the next in one commit).
 * The opener is resolved as the dialog closes, not as it opens: what had the
 * focus may sit in a layer that hands over only in that same commit.
 */
export function useDialogClose({
  onClose,
  canClose,
  onClosing,
}: {
  onClose: () => void;
  canClose?: () => boolean;
  onClosing?: () => void;
}) {
  const [open, setOpen] = React.useState(true);
  const latest = useLatest({ onClose, canClose, onClosing });
  const phase = React.useRef<'open' | 'closing' | 'closed'>('open');
  const exitTimer = React.useRef<number | undefined>(undefined);
  // Read while rendering, before an autofocus field inside takes the focus.
  const [opened] = React.useState(() => document.activeElement);
  const content = React.useRef<HTMLDivElement | null>(null);
  // A leave gave focus back already: the unmount's own would undo `then`'s move.
  const handedBack = React.useRef(false);
  React.useEffect(() => () => window.clearTimeout(exitTimer.current), []);
  const focusOpener = React.useCallback(() => {
    const opener = openerOf(opened);
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
  }, [opened]);
  const finish = React.useCallback(() => {
    if (phase.current === 'closed') return;
    phase.current = 'closed';
    window.clearTimeout(exitTimer.current);
    latest.current.onClose();
  }, [latest]);
  const requestClose = React.useCallback(() => {
    if (phase.current !== 'open') return;
    const { canClose: ask, onClosing: closing } = latest.current;
    if (ask && !ask()) return;
    phase.current = 'closing';
    if (content.current) handOver(content.current, opened);
    closing?.();
    if (reducedMotion()) return finish();
    setOpen(false);
    exitTimer.current = window.setTimeout(finish, EXIT_FALLBACK_MS);
  }, [latest, finish, opened]);
  const leave = React.useCallback(
    (then: () => void) => {
      // A second pick on the fading card (a double click) must not run twice.
      if (phase.current !== 'open') return;
      requestClose();
      if (phase.current === 'open') return;
      // A task later, once the close's render has released the focus trap.
      // Queued now, before a card that skips its exit (reduced motion)
      // unmounts, so Radix's own hand-back, a task after that, comes later.
      window.setTimeout(() => {
        handedBack.current = true;
        focusOpener();
        then();
      }, 0);
    },
    [requestClose, focusOpener],
  );
  // Radix composes this with a ref of its own made each render, so React
  // detaches and reattaches it on every render: only a card gone from the
  // page once the commit is done has unmounted. The first attach opens the
  // layer, in the commit that mounts the card.
  const contentRef = React.useCallback(
    (el: HTMLDivElement | null) => {
      content.current = el;
      if (!el) return;
      openLayer(el, requestClose);
      return () => {
        content.current = null;
        queueMicrotask(() => {
          if (!el.isConnected) handOver(el, opened);
        });
      };
    },
    [opened, requestClose],
  );
  return {
    open,
    requestClose,
    leave,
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
      ...LAYER_ATTR,
      ref: contentRef,
      onEscapeKeyDown: (e: KeyboardEvent) => {
        // A keydown can target `document` (no element focused), which has no `closest`.
        const target = e.target instanceof Element ? e.target : null;
        if (target?.closest(OWNS_ESCAPE)) return e.preventDefault();
        // The dialog's Esc goes no further: not to a terminal inside it, nor the keymap.
        e.stopPropagation();
        // A layer just opened over this one, which Radix doesn't know yet, takes it.
        if (content.current && escapeAbove(content.current)) e.preventDefault();
      },
      onCloseAutoFocus: (e: Event) => {
        e.preventDefault();
        // Radix asks a task after the unmount: a layer opened while this one
        // faded (a box opened again) may hold the focus by then, and keeps it.
        const inLayer = document.activeElement?.closest('[data-layer]');
        if (!handedBack.current && !inLayer) focusOpener();
      },
    },
  };
}

/** The scrim over the app, holding the card. `top` pins the card's top a fixed
 *  offset down (10vh, which with a dialog's 86vh cap still fits the window). */
export function overlayClass(anchor: 'center' | 'top' = 'center') {
  return cn(
    'fixed inset-0 z-50 flex justify-center bg-scrim',
    'data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out',
    anchor === 'top' ? 'items-start pt-[10vh]' : 'items-center',
  );
}

/** The card. no-drag: Electron applies the titlebar's drag region regardless
 *  of stacking, so without it a tall card's top edge (the diff editor's header
 *  buttons) sits under the drag strip and swallows clicks. */
export const CARD_CLASS =
  'titlebar-no-drag relative flex flex-col rounded-2xl bg-dialog text-ink shadow-raised outline-none data-[state=open]:animate-scale-in data-[state=closed]:animate-scale-out';

interface ModalProps {
  onClose: () => void;
  /** As its exit starts: from then on, what opens it again opens a new one. */
  onClosing?: () => void;
  /** Asked before any close starts (Escape, backdrop, a close button); false
   *  keeps the modal open, e.g. while a review posts. */
  canClose?: () => boolean;
  /** Tailwind sizing for the card; required, so a confirm never gets a Settings-sized card. */
  size: string;
  /** 'visible' lets content inside (an absolutely positioned dropdown) escape the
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
 * autofocus field inside, else to its `[data-autofocus]` element (a list
 * without an input), else to the card itself (not its first control, whose
 * tooltip would open and take the first Esc).
 */
export function Modal({
  onClose,
  onClosing,
  canClose,
  size,
  overflow = 'hidden',
  anchor = 'center',
  'aria-label': ariaLabel,
  children,
}: ModalProps) {
  const close = useDialogClose({ onClose, canClose, onClosing });
  const overlay = React.useRef<HTMLDivElement>(null);
  return (
    <DialogPrimitive.Root {...close.root}>
      <DialogPrimitive.Portal forceMount>
        <DialogPrimitive.Overlay
          ref={overlay}
          forceMount
          className={overlayClass(anchor)}
          {...close.overlay}
        >
          <DialogPrimitive.Content
            forceMount
            aria-label={ariaLabel}
            className={cn(
              CARD_CLASS,
              size,
              overflow === 'visible' ? 'overflow-visible' : 'overflow-hidden',
            )}
            {...close.content}
            onOpenAutoFocus={(e) => {
              e.preventDefault();
              // Focus moved here, inside Radix's trap, is what the trap pulls a
              // Tab or a stray focus back to; focus taken before it mounted isn't.
              const card = e.currentTarget as HTMLElement;
              const target = card.querySelector<HTMLElement>('[data-autofocus]') ?? card;
              target.focus({ preventScroll: true });
            }}
            onPointerDownOutside={(e) => {
              if (e.detail.originalEvent.target !== overlay.current) e.preventDefault();
            }}
          >
            <ModalCloseContext.Provider value={{ close: close.requestClose, leave: close.leave }}>
              {children}
            </ModalCloseContext.Provider>
          </DialogPrimitive.Content>
        </DialogPrimitive.Overlay>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
