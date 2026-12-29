import { clock, spendClicks, type Teardown } from '@renderer/platform';
import { focus } from './focus';

/** The frame the keyboard is in: its page has it, and nothing here hears a key. */
export function focusedFrame(): HTMLIFrameElement | null {
  const at = document.activeElement;
  return at instanceof HTMLIFrameElement ? at : null;
}

/**
 * Keeps a page from taking the keyboard back once the person has gone from it, whichever way, and
 * reading what is typed elsewhere: only they, or Dash, put the keyboard in a frame.
 */
export function guardKeyboard(): Teardown {
  /** Whether the keyboard is in a frame, as the window last heard: it is told as that begins and ends. */
  let wasInFrame = false;
  /** What had the keyboard here last. */
  let holder: HTMLElement | null = null;
  /** Whether Dash moved the focus into a frame; a page, or a press in it, does so without a `focusin`. */
  let isGiven = false;

  // A press beside the frame, before the keyboard goes with it.
  const onPointerDown = () => {
    if (focusedFrame()) spendClicks();
  };
  // Any other way out: Dash moves the focus, or Tab leads out of the page.
  const onFocus = () => {
    if (wasInFrame) spendClicks();
    wasInFrame = false;
  };
  const onFocusIn = ({ target }: FocusEvent) => {
    isGiven = target instanceof HTMLIFrameElement;
    if (!isGiven && target instanceof HTMLElement) holder = target;
  };
  const onBlur = () => {
    wasInFrame = !!focusedFrame();
    if (!wasInFrame) return;
    isGiven = false;
    // Later: the `focusin` of Dash's own move comes after this.
    clock.after(0, () => {
      // A press or a key in a page counts here too. Without one, the page asked for the keyboard
      // just before its click was used up, as it can when Tab leads out of it, and got it after.
      const frame = focusedFrame();
      if (!frame || isGiven || navigator.userActivation.isActive) return;
      frame.blur();
      if (holder?.isConnected) holder.focus({ preventScroll: true });
      focus.heal();
    });
  };

  window.addEventListener('pointerdown', onPointerDown, true);
  window.addEventListener('focus', onFocus);
  window.addEventListener('focusin', onFocusIn, true);
  window.addEventListener('blur', onBlur);
  return () => {
    window.removeEventListener('pointerdown', onPointerDown, true);
    window.removeEventListener('focus', onFocus);
    window.removeEventListener('focusin', onFocusIn, true);
    window.removeEventListener('blur', onBlur);
  };
}
