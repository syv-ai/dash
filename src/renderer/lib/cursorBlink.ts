import { reducedMotion } from './motion';

/** How long a cursor blinks after a key or focus: GTK's `gtk-cursor-blink-timeout`. */
export const BLINK_FOR_MS = 10_000;

/**
 * Blinks a text cursor (a terminal's, an editor's) for a while after the
 * person types or focuses it, then holds it still, as GTK does. Each blink is
 * a frame (xterm redraws the cursor row even with the cursor hidden), and
 * while frames keep coming Chromium's GPU process keeps the window's buffers:
 * a focused, blinking terminal held about 170 MB more than a still one.
 * Under reduced motion it never blinks.
 */
export class CursorBlink {
  private blinking = false;
  private cancel: (() => void) | null = null;

  constructor(
    private readonly set: (blink: boolean) => void,
    /** Runs `fn` once after `ms`; returns its cancel (`clock.after`). */
    private readonly after: (ms: number, fn: () => void) => () => void,
    private readonly still: () => boolean = reducedMotion,
  ) {}

  wake(): void {
    if (this.still()) return;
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
