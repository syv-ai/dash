import type { KeyboardEvent, ReactNode, Ref } from 'react';
import { cn } from '@renderer/lib';
import { focusDock, isOnFirst, moveAmongAnswers } from './dockFocus';

interface KeyAreaProps {
  /** Too many answers to show in full: they scroll, and give way before the text they are about. */
  long: boolean;
  /** A key pressed on one of the answers. True when it took it. */
  onKey: (key: string) => boolean;
  onEscape: () => void;
  /** ↑ on the first answer: gives the keyboard to what stands over them, false where nothing does. */
  onAbove?: () => boolean;
  ref?: Ref<HTMLDivElement>;
  children: ReactNode;
}

const isField = (target: Element) => target.matches('input, textarea');

/** The answers to a prompt, picked by Claude Code's own keys from whichever of them has focus; the arrow keys move among them. */
export function KeyArea({ long, onKey, onEscape, onAbove, ref, children }: KeyAreaProps) {
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const target = e.target as Element;
    if (e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') {
      // Out of the note first: what is written there is kept.
      if (isField(target)) focusDock(e.currentTarget);
      else onEscape();
      e.preventDefault();
    } else if (e.key === 'ArrowUp' && isOnFirst(e.currentTarget) && onAbove?.()) {
      e.preventDefault();
    } else if (!isField(target) && (onKey(e.key) || moveAmongAnswers(e.currentTarget, e.key))) {
      e.preventDefault();
    }
  };
  return (
    <div
      ref={ref}
      onKeyDown={onKeyDown}
      className={cn('flex flex-col gap-3', long ? 'min-h-60 shrink-99' : 'shrink-0')}
    >
      {children}
    </div>
  );
}
