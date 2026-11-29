import * as React from 'react';
import { cn, MOTION_MS } from '@renderer/lib';
import { usePresence } from '@renderer/ui/hooks';

/**
 * A layer that fills its positioned parent (`absolute inset-0`, above its
 * content), its children centred. `solid` covers what is under it (the
 * ground, or `background`, a runtime colour such as a terminal theme's);
 * `veil` lets it show through a faint tint and never takes the pointer.
 *
 * It mounts and fades in as it opens, and fades out (`duration-calm`) as it
 * closes, then unmounts itself; closed, it no longer takes the pointer.
 */
export function Overlay({
  open,
  tone = 'solid',
  background,
  passThrough = false,
  className,
  children,
}: {
  open: boolean;
  tone?: 'solid' | 'veil';
  /** A solid overlay's colour where it isn't a token (a terminal theme's). */
  background?: string;
  /** Pointer events go through to what is under it (always, for a veil). */
  passThrough?: boolean;
  className?: string;
  children?: React.ReactNode;
}) {
  const mounted = usePresence(open, MOTION_MS.calm);
  if (!mounted) return null;
  return (
    <div
      className={cn(
        'absolute inset-0 z-10 flex animate-fade-in items-center justify-center transition-opacity duration-calm ease-settle',
        tone === 'veil' ? 'bg-btn/5' : background ? 'bg-(--overlay)' : 'bg-ground',
        (passThrough || tone === 'veil' || !open) && 'pointer-events-none',
        !open && 'opacity-0',
        className,
      )}
      style={
        background && tone === 'solid'
          ? ({ '--overlay': background } as React.CSSProperties)
          : undefined
      }
    >
      {children}
    </div>
  );
}
