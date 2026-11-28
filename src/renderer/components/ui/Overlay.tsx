import * as React from 'react';
import { cn } from '../../lib/cn';

/**
 * A layer that fills its positioned parent (`absolute inset-0`, above its
 * content), its children centred. `solid` covers what is under it (the
 * ground, or `background`, a runtime colour such as a terminal theme's);
 * `veil` lets it show through a faint tint and never takes the pointer.
 *
 * It fades in as it mounts (`enter="cut"` appears at once, to hide what is
 * under it straight away) and fades with `visible` (`duration-calm`); the
 * caller unmounts it once it has faded out.
 */
export function Overlay({
  tone = 'solid',
  visible = true,
  enter = 'fade',
  background,
  passThrough = false,
  className,
  children,
}: {
  tone?: 'solid' | 'veil';
  visible?: boolean;
  enter?: 'fade' | 'cut';
  /** A solid overlay's colour where it isn't a token (a terminal theme's). */
  background?: string;
  /** Pointer events go through to what is under it (always, for a veil). */
  passThrough?: boolean;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        'absolute inset-0 z-10 flex items-center justify-center transition-opacity duration-calm ease-settle',
        tone === 'veil' ? 'bg-btn/5' : !background && 'bg-ground',
        (passThrough || tone === 'veil') && 'pointer-events-none',
        enter === 'fade' && 'animate-fade-in',
        !visible && 'opacity-0',
        className,
      )}
      style={background && tone === 'solid' ? { background } : undefined}
    >
      {children}
    </div>
  );
}
