import { caught } from '@shared/caught';

/** Losses within this window count toward the fallback. */
export const WEBGL_LOSS_WINDOW_MS = 60_000;
/** This many losses within the window move a terminal to the DOM renderer. */
const WEBGL_MAX_LOSSES = 3;

/**
 * Records a WebGL context loss and decides whether the terminal reloads WebGL
 * or stays on xterm's DOM renderer. A GPU process crash or driver reset loses
 * the context, and a GPU that keeps failing would lose every reload too;
 * falling back after repeated losses keeps a loss from ever looping.
 */
export function recordContextLoss(
  losses: readonly number[],
  now: number,
): { losses: number[]; fallback: boolean } {
  const recent = [...losses.filter((t) => now - t < WEBGL_LOSS_WINDOW_MS), now];
  return { losses: recent, fallback: recent.length >= WEBGL_MAX_LOSSES };
}

/** The parts of xterm's WebglAddon the lifecycle uses. */
export interface WebglAddonLike {
  dispose(): void;
  onContextLoss(cb: () => void): unknown;
}

/** The parts of a WebGL context needed to free it. */
export interface LosableContext {
  getExtension(name: 'WEBGL_lose_context'): { loseContext(): void } | null;
}

/**
 * Owns a terminal's WebGL addon while the terminal is shown: attach() loads
 * it, detach() and dispose() free its context, so only terminals on screen
 * hold one (each costs 17–20 MB of GPU memory at a full-height pane, more as
 * the pane grows). Repeated losses leave the terminal on the DOM renderer for
 * good.
 */
export class WebglLifecycle<A extends WebglAddonLike = WebglAddonLike> {
  private addon: A | null = null;
  private attached = false;
  private cancelRelease: (() => void) | null = null;
  private disposed = false;
  private losses: number[] = [];
  private fallback = false;

  constructor(
    private readonly deps: {
      /** Build a new addon (imports @xterm/addon-webgl). */
      create: () => Promise<A>;
      install: (addon: A) => void;
      /** The addon's live WebGL context, read just before it is disposed. */
      findContext: () => LosableContext | null;
      now?: () => number;
      /** Runs `fn` after the current task; returns its cancel. */
      defer?: (fn: () => void) => () => void;
    },
  ) {}

  get loaded(): boolean {
    return this.addon !== null;
  }

  get fellBack(): boolean {
    return this.fallback;
  }

  async attach(): Promise<void> {
    if (this.disposed) return;
    this.attached = true;
    this.cancelRelease?.();
    this.cancelRelease = null;
    await this.load();
  }

  /**
   * Frees the context after the current task; xterm keeps its buffer on the
   * DOM renderer meanwhile. Deferred because a pane's effect re-runs (a
   * prop change, StrictMode) detach and attach in one task, and keeping the
   * addon then spares a renderer swap and a DOM-painted frame.
   */
  detach(): void {
    this.attached = false;
    if (this.cancelRelease || !this.addon) return;
    this.cancelRelease = (this.deps.defer ?? deferTask)(() => {
      this.cancelRelease = null;
      this.release();
    });
  }

  dispose(): void {
    this.disposed = true;
    this.attached = false;
    this.cancelRelease?.();
    this.cancelRelease = null;
    this.release();
  }

  private async load(): Promise<void> {
    if (this.addon || this.fallback) return;
    let addon: A | null = null;
    try {
      addon = await this.deps.create();
      // Detached, disposed, or another load won while the import resolved.
      // Not installed yet, so nothing to free: drop it.
      if (!this.attached || this.addon || this.fallback) return;
      const installed = addon;
      addon.onContextLoss(() => this.onContextLoss(installed));
      this.deps.install(addon);
      this.addon = addon;
    } catch (err) {
      // A failure here would fail again on every show.
      this.fallback = true;
      caught('terminal.webglLoad', err, 'WebGL failed; the DOM renderer draws');
      try {
        addon?.dispose();
      } catch {
        // Never installed, or half: nothing more to free.
      }
    }
  }

  /** Drop the addon; xterm swaps in its DOM renderer and repaints. */
  private release(): void {
    const addon = this.addon;
    if (!addon) return;
    this.addon = null;
    let gl: LosableContext | null = null;
    try {
      gl = this.deps.findContext();
    } catch {
      // No context to free; dispose still detaches the canvas.
    }
    try {
      addon.dispose();
    } catch (err) {
      caught('terminal.webglDispose', err, 'the WebGL addon was not disposed');
    }
    // dispose() only drops the canvas, which keeps its context counted toward
    // Chromium's cap until GC. Lose it explicitly, after dispose so the
    // addon's own context-lost listener is gone and this isn't seen as a loss.
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  }

  private onContextLoss(addon: A): void {
    if (addon !== this.addon) return; // a released addon's late loss
    this.release();
    const { losses, fallback } = recordContextLoss(this.losses, (this.deps.now ?? Date.now)());
    this.losses = losses;
    if (fallback) {
      this.fallback = true;
      console.info('[terminal] WebGL context lost repeatedly, staying on DOM renderer');
      return;
    }
    // A loss during the deferred release waits for the next attach().
    if (this.attached) void this.load();
  }
}

function deferTask(fn: () => void): () => void {
  const timer = setTimeout(fn, 0);
  return () => clearTimeout(timer);
}
