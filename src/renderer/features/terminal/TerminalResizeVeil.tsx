import { cn } from '@renderer/lib';
import { sheetSurface } from '@renderer/ui/blocks';
import { useResizeVeil } from './engine/useXtermHost';

/**
 * Covers a terminal pane while its size changes (a sidebar easing, a drag),
 * so its stretched grid and the program's redraw don't show: a `ground`
 * curtain that drops in at once and, as the veil lifts, sweeps off left to
 * right, revealing the settled terminal behind it (`.terminal-curtain` in
 * index.css). Pointer events pass through, and the keyboard stays with
 * xterm, so it never blocks input. Place it over the pane's terminal, in a
 * `relative` box.
 */
export function TerminalResizeVeil({ id }: { id: string | null }) {
  const shown = useResizeVeil(id);
  return (
    <div
      aria-hidden
      data-shown={shown || undefined}
      className={cn(
        'terminal-curtain pointer-events-none absolute inset-0 z-10',
        // The terminal's own sheet, so the sweep reads as the pane, not a block.
        sheetSurface,
      )}
    />
  );
}
