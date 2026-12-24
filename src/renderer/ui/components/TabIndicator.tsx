import * as React from 'react';
import { cn, EASE, reducedMotion } from '@renderer/lib';
import { observeSize } from '@renderer/ui/hooks';
import { TAB_SLIDE_MS } from './tabMotion';

/**
 * The strip's selected tab: a measuring copy has no role. Never told by
 * `aria-hidden`, which an open menu or dialog puts on the whole page.
 */
const SELECTED = '[role="tab"][aria-selected="true"]';

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const same = (a: Box | null, b: Box | null) =>
  !!a && !!b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/** The layout fields `boxIn` reads: an `HTMLElement`'s. */
interface LaidOut {
  offsetLeft: number;
  offsetTop: number;
  offsetWidth: number;
  offsetHeight: number;
  offsetParent: unknown;
  parentElement: unknown;
  clientLeft: number;
  clientTop: number;
  scrollLeft: number;
  scrollTop: number;
}

/**
 * Where `tab` lays out in `host`'s padding box, scrolled content included:
 * its offsets summed up the offset-parent chain to `host`, less the scroll
 * of every box between them, positioned or not (offsets never count a
 * scroll, and a box that isn't positioned is no offset parent). Layout, not
 * `getBoundingClientRect`, so no transform counts: not a tab's own entrance
 * (`drawer-tab-in` rises 4px), and not one it is caught in mid-way, either
 * of which the surface would keep once it ended (a transform fires no
 * `ResizeObserver`). Whole pixels, as the offsets come.
 */
export function boxIn(host: LaidOut, tab: LaidOut): Box {
  let x = tab.offsetLeft;
  let y = tab.offsetTop;
  for (
    let p = tab.offsetParent as LaidOut | null;
    p && p !== host;
    p = p.offsetParent as LaidOut | null
  ) {
    x += p.offsetLeft + p.clientLeft;
    y += p.offsetTop + p.clientTop;
  }
  for (
    let p = tab.parentElement as LaidOut | null;
    p && p !== host;
    p = p.parentElement as LaidOut | null
  ) {
    x -= p.scrollLeft;
    y -= p.scrollTop;
  }
  return { x, y, w: tab.offsetWidth, h: tab.offsetHeight };
}

const at = (b: Box) => ({ translate: `${b.x}px ${b.y}px`, width: `${b.w}px`, height: `${b.h}px` });

/** Where a sliding surface shows right now. */
function midway(el: HTMLElement) {
  const { translate, width, height } = getComputedStyle(el);
  return { translate, width, height };
}

/**
 * A strip's selected-tab surface, one box that slides from tab to tab under
 * tabs that draw no selected surface of their own (their shape's `indicated`).
 * Render it as the strip's first child. It is placed against its containing
 * block, so a strip that scrolls as a whole should be positioned: the surface
 * then scrolls with its tabs. It slides when `active` changes; any other move
 * (a resize, a tab's width, a track inside the strip scrolling) it follows at
 * once.
 */
export function TabIndicator({ active, className }: { active: unknown; className?: string }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const shown = React.useRef<{ active: unknown; box: Box | null }>({ active, box: null });

  const place = React.useCallback((next: unknown, retry = true) => {
    const el = ref.current;
    if (!el) return;
    const host = el.offsetParent;
    const tab = el.parentElement?.querySelector<HTMLElement>(SELECTED);
    const was = shown.current;
    if (!(host instanceof HTMLElement) || !tab) {
      el.style.visibility = 'hidden';
      shown.current = { active: next, box: null };
      // Out of the document: a strip re-parented within one task (e.g.
      // `MovableSlot`) is taken out and put back, which neither renders it
      // again nor fires a `ResizeObserver`, so look once more next frame. A
      // longer absence ends in a resize, which `follow` hears.
      if (retry && !el.isConnected) requestAnimationFrame(() => place(next, false));
      return;
    }
    const box = boxIn(host, tab);
    if (was.active === next && same(was.box, box)) return;
    // Where it shows, read before it moves: a running slide ends on the box
    // it lays out at, so once that changes the slide shows somewhere else.
    const running = el.getAnimations();
    const from = running.length > 0 ? midway(el) : was.box && at(was.box);
    Object.assign(el.style, at(box), { visibility: 'visible' });
    shown.current = { active: next, box };
    if (was.active === next || !from || reducedMotion()) return;
    // From where it shows (mid-slide, where that slide has got to); the end
    // is wherever it lays out, so a resize mid-slide lands right.
    running.forEach((a) => a.cancel());
    el.animate([{ ...from, offset: 0 }], { duration: TAB_SLIDE_MS, easing: EASE.settle });
  }, []);

  // Every render: the strip's tabs may have moved or changed.
  React.useLayoutEffect(() => place(active));

  // A move without a render: the strip (shown again, resized), the
  // selected tab resizing, or a track in the strip scrolling (focus scrolls
  // even an `overflow-hidden` one). It follows at once. Scroll events don't
  // bubble, so the strip hears its tracks' in the capture phase.
  React.useEffect(() => {
    const el = ref.current;
    const strip = el?.parentElement;
    if (!el || !strip) return;
    const follow = () => place(shown.current.active);
    const host = el.offsetParent && el.offsetParent !== strip ? el.offsetParent : null;
    const tab = strip.querySelector(SELECTED);
    const offs = [strip, host, tab]
      .filter((n): n is Element => !!n)
      .map((n) => observeSize(n, follow, { immediate: false }));
    strip.addEventListener('scroll', follow, { capture: true, passive: true });
    return () => {
      offs.forEach((off) => off());
      strip.removeEventListener('scroll', follow, { capture: true });
    };
  }, [active, place]);

  return (
    <div
      ref={ref}
      aria-hidden
      className={cn('pointer-events-none invisible absolute top-0 left-0', className)}
    />
  );
}
