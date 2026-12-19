import { clock, type Unsubscribe } from '@renderer/platform';

/** How long the cursor blinks after a key or focus: GTK's `gtk-cursor-blink-timeout`. */
export const BLINK_FOR_MS = 10_000;

/**
 * Blinks a terminal's cursor for a while after the person types or focuses
 * it, then holds it still, as GTK terminals do. Each blink is a frame, even
 * with the cursor hidden (xterm redraws the cursor row either way), and while
 * frames keep coming Chromium's GPU process keeps the window's buffers: a
 * focused, blinking terminal held about 190 MB more than a still one.
 */
export class CursorBlink {
  private blinking = false;
  private cancel: Unsubscribe | null = null;

  constructor(
    private readonly set: (blink: boolean) => void,
    private readonly after: (ms: number, fn: () => void) => Unsubscribe = (ms, fn) =>
      clock.after(ms, fn),
  ) {}

  wake(): void {
    this.cancel?.();
    this.cancel = this.after(BLINK_FOR_MS, () => {
      this.cancel = null;
      this.apply(false);
    });
    this.apply(true);
  }

  dispose(): void {
    this.cancel?.();
    this.cancel = null;
  }

  private apply(blink: boolean): void {
    if (blink === this.blinking) return;
    this.blinking = blink;
    this.set(blink);
  }
}
