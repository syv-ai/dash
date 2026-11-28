/** How long the "Resuming your session" overlay shows at least, so a quick
 *  restart doesn't flash it. */
export const OVERLAY_MIN_MS = 2000;

/**
 * An agent pane's restart overlay: up when its session starts restarting,
 * down once it is ready again, but never before it has shown for
 * `OVERLAY_MIN_MS`.
 */
export class RestartOverlay {
  private startedAt = 0;

  constructor(private readonly show: (shown: boolean) => void) {}

  restarting(): void {
    this.startedAt = Date.now();
    this.show(true);
  }

  ready(): void {
    const remaining = Math.max(0, OVERLAY_MIN_MS - (Date.now() - this.startedAt));
    setTimeout(() => this.show(false), remaining);
  }
}
