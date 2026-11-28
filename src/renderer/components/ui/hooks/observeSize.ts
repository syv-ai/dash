/**
 * Element sizes for the whole app through one `ResizeObserver` per box kind.
 * No React. Sizes are whole pixels and compared before anyone hears of
 * them, so a sub-pixel change notifies no one.
 */

export interface Size {
  width: number;
  height: number;
}

type Box = 'content' | 'border';

interface Watched {
  size: Size | null;
  listeners: Set<(size: Size) => void>;
}

interface Observer {
  ro: ResizeObserver;
  watched: Map<Element, Watched>;
}

const observers = new Map<Box, Observer>();

const same = (a: Size | null, b: Size) => !!a && a.width === b.width && a.height === b.height;

const rounded = (width: number, height: number): Size => ({
  width: Math.round(width),
  height: Math.round(height),
});

function entrySize(entry: ResizeObserverEntry, box: Box): Size {
  const sizes = box === 'border' ? entry.borderBoxSize : entry.contentBoxSize;
  const first = sizes?.[0];
  if (first) return rounded(first.inlineSize, first.blockSize);
  return rounded(entry.contentRect.width, entry.contentRect.height);
}

const px = (value: string) => parseFloat(value) || 0;

/**
 * The element's size now, as its observer would report it: layout sizes
 * (`offsetWidth`), so a transform (a dialog's scale-in) doesn't count; the
 * bounding box where there are none (SVG). The content box takes off the
 * padding and border.
 */
function measure(el: Element, box: Box): Size {
  const html = el as HTMLElement;
  let { width, height } =
    typeof html.offsetWidth === 'number'
      ? { width: html.offsetWidth, height: html.offsetHeight }
      : el.getBoundingClientRect();
  if (box === 'content' && typeof getComputedStyle === 'function') {
    const s = getComputedStyle(el);
    width -=
      px(s.paddingLeft) + px(s.paddingRight) + px(s.borderLeftWidth) + px(s.borderRightWidth);
    height -=
      px(s.paddingTop) + px(s.paddingBottom) + px(s.borderTopWidth) + px(s.borderBottomWidth);
  }
  return rounded(Math.max(0, width), Math.max(0, height));
}

function observerFor(box: Box): Observer {
  let o = observers.get(box);
  if (!o) {
    const watched = new Map<Element, Watched>();
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = watched.get(entry.target);
        if (!w) continue;
        const size = entrySize(entry, box);
        if (same(w.size, size)) continue;
        w.size = size;
        for (const listener of [...w.listeners]) listener(size);
      }
    });
    o = { ro, watched };
    observers.set(box, o);
  }
  return o;
}

/**
 * Calls `onSize` with `el`'s size each time it changes, whole pixels;
 * `immediate` (the default) also calls it once now, synchronously, so a
 * first paint already has it. `box`: the content box (default) or the
 * border box. Returns the unsubscribe; the last one for an element stops
 * observing it.
 */
export function observeSize(
  el: Element,
  onSize: (size: Size) => void,
  opts: { box?: Box; immediate?: boolean } = {},
): () => void {
  const box = opts.box ?? 'content';
  const { ro, watched } = observerFor(box);
  let w = watched.get(el);
  if (!w) {
    w = { size: null, listeners: new Set() };
    watched.set(el, w);
    ro.observe(el, { box: box === 'border' ? 'border-box' : 'content-box' });
  }
  const listener = (size: Size) => onSize(size);
  w.listeners.add(listener);
  if (opts.immediate ?? true) {
    w.size ??= measure(el, box);
    onSize(w.size);
  }
  return () => {
    const current = watched.get(el);
    if (!current?.listeners.delete(listener)) return;
    if (current.listeners.size > 0) return;
    watched.delete(el);
    ro.unobserve(el);
  };
}
