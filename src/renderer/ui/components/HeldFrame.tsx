import type { CSSProperties, ReactNode, Ref } from 'react';
import { cn } from '@renderer/lib';
import type { Held } from '@renderer/lib/railCrossing';

/** The content's look as it crosses to or from the rail. */
const FADE = {
  in: 'motion-safe:animate-fade-in',
  out: 'opacity-0 transition-opacity duration-calm ease-settle motion-reduce:transition-none',
} as const;

/**
 * A panel's content, held at a width while the panel eases (`held`): painted
 * at that width and clipped, so it never re-lays out mid-ease, and fading as
 * it crosses the rail (`lib/railCrossing`); `railed`: the rail shows, fading
 * in. `overflow-clip`, not hidden: a clip can't be scrolled, so content
 * taking focus mid-motion can't slide the held layout.
 */
export function HeldFrame({
  held,
  railed = false,
  bodyRef,
  children,
}: {
  held: Held | null;
  railed?: boolean;
  bodyRef?: Ref<HTMLDivElement>;
  children: ReactNode;
}) {
  return (
    <div className={cn('h-full overflow-clip', railed && 'motion-safe:animate-fade-in')}>
      <div
        data-slot="held-frame"
        ref={bodyRef}
        className={cn('h-full', held && 'w-(--held-width)', held?.fade && FADE[held.fade])}
        style={held ? ({ '--held-width': `${held.width}px` } as CSSProperties) : undefined}
      >
        {children}
      </div>
    </div>
  );
}
