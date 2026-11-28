import { clock, type Unsubscribe } from '@renderer/platform';

/** How long the "Resuming your session" overlay shows at least, so a quick
 *  restart doesn't flash it. */
export const OVERLAY_MIN_MS = 2000;

/**
 * An agent pane's restart overlay: up when its session starts restarting,
 * down once it is ready again, but never before it has shown for
 * `OVERLAY_MIN_MS`. A restart that begins before the hide lands cancels it,
 * and so does `dispose` (#127).
 */
export class RestartOverlay {
  private startedAt = 0;
  private hide: Unsubscribe | null = null;

  constructor(private readonly show: (shown: boolean) => void) {}

  restarting(): void {
    this.cancelHide();
    this.startedAt = clock.now();
    this.show(true);
  }

  ready(): void {
    this.cancelHide();
    const remaining = Math.max(0, OVERLAY_MIN_MS - (clock.now() - this.startedAt));
    this.hide = clock.after(remaining, () => {
      this.hide = null;
      this.show(false);
    });
  }

  dispose(): void {
    this.cancelHide();
  }

  private cancelHide(): void {
    this.hide?.();
    this.hide = null;
  }
}
