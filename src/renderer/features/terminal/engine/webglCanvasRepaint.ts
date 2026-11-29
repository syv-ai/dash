import type { Terminal } from '@xterm/xterm';

/** The one xterm internal this needs: its render service's unbatched render. */
interface RenderServiceInternals {
  _renderRows?: (start: number, end: number) => void;
}

/**
 * Repaints `terminal` in the same frame its WebGL `canvas` is resized; returns
 * a disconnect.
 *
 * Setting a canvas's size clears it, and xterm's renderer repaints only on the
 * next animation frame, so the frame between is blank. At a fractional device
 * pixel ratio (Dash's default zoom) a box that only slides sideways flips its
 * device width by a pixel, so the terminal flickered all through a ⌘B ease
 * with the task sidebar expanded, which holds the column's width but moves it
 * (F1).
 *
 * An observer on the same box, created after xterm's, runs after it (observers
 * run in creation order) and renders at once, before the frame paints, through
 * xterm's private `_renderRows`; if a release moves it, the flicker comes back
 * rather than anything breaking.
 */
export function repaintOnCanvasResize(terminal: Terminal, canvas: HTMLCanvasElement): () => void {
  const renderService = (
    terminal as unknown as { _core?: { _renderService?: RenderServiceInternals } }
  )._core?._renderService;
  if (typeof renderService?._renderRows !== 'function') return () => {};
  const observer = new ResizeObserver(() => {
    renderService._renderRows?.(0, terminal.rows - 1);
  });
  observer.observe(canvas, { box: 'device-pixel-content-box' });
  return () => observer.disconnect();
}
