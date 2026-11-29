import type { CSSProperties } from 'react';
import { cn } from '@renderer/lib';

/**
 * A palette's preview (the terminal palette): its background with a dot per
 * accent colour. The colours are data (the palette being previewed), so they
 * are inline. `sm` fits in a select's row beside the palette's name.
 */
export function SwatchStrip({
  background,
  colors,
  size = 'md',
}: {
  background: string;
  colors: string[];
  size?: 'sm' | 'md';
}) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex shrink-0 items-center rounded-md ring-1 ring-line ring-inset',
        size === 'sm' ? 'h-4 gap-0.5 rounded-sm px-1' : 'h-7 gap-1 px-2',
        'bg-(--swatch)',
      )}
      style={{ '--swatch': background } as CSSProperties}
    >
      {colors.map((c, i) => (
        <span
          key={i}
          className="size-1.5 rounded-full bg-(--swatch)"
          style={{ '--swatch': c } as CSSProperties}
        />
      ))}
    </span>
  );
}
