import * as React from 'react';
import { createPortal } from 'react-dom';
import { useLatest } from '@renderer/ui/hooks';
import { Keys } from './kbd';
import { topLayer } from './layer';

/*
 * Every control that shows a shortcut in its tooltip, shown at once while the
 * reveal key is held (`useShortcutReveal`, in the keyboard store): the same
 * keycaps on the control itself. A tooltip registers its trigger here, so
 * a control gets its hint by declaring its shortcut once, where its tooltip
 * already takes it.
 */

const targets = new Map<Element, { readonly current: readonly string[] | undefined }>();

/** A hint's key, kept per element: a parent's re-render re-attaches its trigger's ref
 *  (Radix composes it anew), which must not replay the hint's fade. */
const ids = new WeakMap<Element, number>();
let nextId = 0;
const idOf = (el: Element): number => {
  const known = ids.get(el);
  if (known !== undefined) return known;
  ids.set(el, nextId);
  return nextId++;
};

/** A ref for a control whose shortcut is `keys`: while it is mounted, the hints know it. */
export function useShortcutTarget(
  keys: readonly string[] | undefined,
): (el: Element | null) => (() => void) | undefined {
  const latest = useLatest(keys);
  return React.useCallback(
    (el: Element | null) => {
      if (!el) return undefined;
      targets.set(el, latest);
      return () => void targets.delete(el);
    },
    [latest],
  );
}

/** What `hintPlace` reads of a control (an Element; a fake in a test). */
export interface HintTarget {
  closest(selector: string): unknown;
  matches(selector: string): boolean;
  contains(other: unknown): boolean;
  getBoundingClientRect(): Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>;
  checkVisibility?(options: Record<string, boolean>): boolean;
}

/** What `hintPlace` reads of the window. */
export interface HintScreen {
  /** The topmost open dialog, menu, popover or select list. */
  layer: { contains(other: unknown): boolean } | undefined;
  /** What a press at (x, y) lands on. */
  at(x: number, y: number): unknown;
  width: number;
  height: number;
}

/**
 * The control a hint stands by (its middle, its top and bottom edges, in the
 * window), or null when its
 * shortcut isn't one to offer now: greyed out, inert, hidden (by display,
 * visibility or opacity: a row's hover actions), under an open layer, or
 * where a press would not land on it (off the window, scrolled out of its
 * list, covered).
 */
export function hintPlace(el: HintTarget, screen: HintScreen): HintAnchor | null {
  if (el.closest('[inert]') || el.matches(':disabled, [aria-disabled="true"]')) return null;
  if (screen.layer && !screen.layer.contains(el)) return null;
  // Both option names: Chromium took `opacityProperty` and `visibilityProperty` later.
  const visible = el.checkVisibility?.({
    checkOpacity: true,
    checkVisibilityCSS: true,
    opacityProperty: true,
    visibilityProperty: true,
  });
  if (visible === false) return null;
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return null;
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  if (x < 0 || y < 0 || x >= screen.width || y >= screen.height) return null;
  const hit = screen.at(x, y);
  return hit && el.contains(hit) ? { x, top: rect.top, bottom: rect.top + rect.height } : null;
}

/** Where a hint stands: its control's middle and its top and bottom edges. */
export interface HintAnchor {
  x: number;
  top: number;
  bottom: number;
}

/** A hint as laid out: its anchor (`hintPlace`) and its size. */
export interface HintBox extends HintAnchor {
  width: number;
  height: number;
}

const HINT_GAP = 4;

/**
 * Each hint's centre: just below its control, clear of it (above it where
 * the window ends first), then, once neighbours no longer overlap: hints on one line
 * (their boxes overlapping in height) keep their order and move apart
 * sideways, as little as they must, and all stay inside the window. Two icon
 * buttons side by side are narrower than their chords' keycaps.
 */
export function spreadHints(
  boxes: readonly HintBox[],
  width: number,
  height: number,
): { x: number; y: number }[] {
  const out = boxes.map((b) => {
    const half = b.height / 2 + HINT_GAP;
    const below = b.bottom + half;
    const y = below <= height - half ? below : b.top - half;
    return { x: b.x, y: Math.max(half, Math.min(y, height - half)) };
  });
  const lay = (line: number[]) => {
    line.sort((a, b) => out[a]!.x - out[b]!.x);
    let right = -Infinity;
    for (const i of line) {
      const left = Math.max(out[i]!.x - boxes[i]!.width / 2, right + HINT_GAP, HINT_GAP);
      out[i]!.x = left + boxes[i]!.width / 2;
      right = left + boxes[i]!.width;
    }
    let limit = width - HINT_GAP;
    for (const i of [...line].reverse()) {
      const end = Math.min(out[i]!.x + boxes[i]!.width / 2, limit);
      out[i]!.x = end - boxes[i]!.width / 2;
      limit = end - boxes[i]!.width - HINT_GAP;
    }
  };
  const byLine = boxes.map((_, i) => i).sort((a, b) => out[a]!.y - out[b]!.y);
  let line: number[] = [];
  for (const i of byLine) {
    const first = line[0];
    if (
      first !== undefined &&
      out[i]!.y - out[first]!.y >= (boxes[i]!.height + boxes[first]!.height) / 2
    ) {
      lay(line);
      line = [];
    }
    line.push(i);
  }
  lay(line);
  return out;
}

interface Hint extends HintAnchor {
  id: number;
  keys: readonly string[];
}

/**
 * One hint per chord: where two controls on screen share one (the task
 * sidebar's header button and its folded rail), the smallest keeps it, the
 * button a press means rather than a surface around it.
 */
export function onePerChord<T extends { keys: readonly string[]; area: number }>(
  hints: readonly T[],
): T[] {
  const kept = new Map<string, T>();
  for (const hint of hints) {
    const chord = hint.keys.join(' ');
    const held = kept.get(chord);
    if (!held || hint.area < held.area) kept.set(chord, hint);
  }
  return [...kept.values()];
}

function placeHints(): Hint[] {
  const screen: HintScreen = {
    layer: topLayer(),
    at: (x, y) => document.elementFromPoint(x, y),
    width: window.innerWidth,
    height: window.innerHeight,
  };
  const hints: (Hint & { area: number })[] = [];
  for (const [el, latest] of targets) {
    const keys = latest.current;
    if (!keys?.length) continue;
    const at = hintPlace(el, screen);
    const { width, height } = el.getBoundingClientRect();
    if (at) hints.push({ id: idOf(el), keys, area: width * height, ...at });
  }
  return onePerChord(hints);
}

/**
 * The hints, while `shown`: each control's keycaps just below it, in a
 * layer of their own above the page, so no list's overflow cuts them and
 * nothing moves. They take no pointer, and follow a scroll or a resize.
 */
export function ShortcutHints({ shown }: { shown: boolean }) {
  return shown ? <HintLayer /> : null;
}

function HintLayer() {
  const [hints, setHints] = React.useState(placeHints);
  const layer = React.useRef<HTMLDivElement>(null);
  // Their sizes are known only once drawn: moved apart before the first paint.
  React.useLayoutEffect(() => {
    const els = [...(layer.current?.children ?? [])] as HTMLElement[];
    const boxes = hints.map((hint, i) => ({
      x: hint.x,
      top: hint.top,
      bottom: hint.bottom,
      width: els[i]?.offsetWidth ?? 0,
      height: els[i]?.offsetHeight ?? 0,
    }));
    spreadHints(boxes, window.innerWidth, window.innerHeight).forEach((at, i) => {
      els[i]?.style.setProperty('--hint-x', `${at.x}px`);
      els[i]?.style.setProperty('--hint-y', `${at.y}px`);
    });
  }, [hints]);
  React.useEffect(() => {
    let frame = 0;
    const again = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setHints(placeHints()));
    };
    window.addEventListener('scroll', again, true);
    window.addEventListener('resize', again);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', again, true);
      window.removeEventListener('resize', again);
    };
  }, []);
  // react-dom's portal, not Radix's: Radix mounts its content a render late,
  // after the layout effect that measures it.
  return createPortal(
    <div ref={layer} aria-hidden className="pointer-events-none fixed inset-0 z-[9999]">
      {hints.map((hint) => (
        <span
          key={hint.id}
          data-shortcut-hint=""
          className="absolute top-(--hint-y) left-(--hint-x) -translate-x-1/2 -translate-y-1/2 animate-fade-in rounded-md bg-raised p-0.5 shadow-raised"
          style={
            { '--hint-x': `${hint.x}px`, '--hint-y': `${hint.bottom}px` } as React.CSSProperties
          }
        >
          <Keys keys={hint.keys} />
        </span>
      ))}
    </div>,
    document.body,
  );
}
