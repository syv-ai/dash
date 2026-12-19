import * as React from 'react';

/*
 * Where focus goes back to when a dialog closes. A dialog keeps what had the
 * focus as it opened, but that can sit in a layer that is going away: a menu,
 * popover or select list whose row opened it, or a confirm still fading out.
 * Each such layer hands over to its own opener, recorded here, keyed by the
 * layer's surface (marked `data-layer`): a menu, popover or select list from
 * the moment it opens, a dialog from the moment its close starts (or it
 * unmounts unclosed).
 *
 * And which layer is on top, for Esc. Radix gives Esc to its topmost layer,
 * but learns a layer opened only a render after the commit that mounts it,
 * while the focus is in the new layer already: until that render the layer
 * under it hears the Esc (Esc on a confirm just up closed the dialog behind
 * it). So a dialog that hears Esc asks `escapeAbove` first; the open layers
 * are kept here from the commit each mounts in.
 */

const openers = new WeakMap<Element, Element | null>();

/** Every surface that can hand focus over carries it. */
export const LAYER_ATTR = { 'data-layer': '' } as const;

/** The open layers' surfaces, bottom to top (a Set keeps the order it was given). */
const open = new Set<Element>();
/** What Esc does on a layer that takes it through Dash: a dialog's close. */
const escapes = new WeakMap<Element, () => void>();

/** The topmost open layer, dropping those gone from the page. */
export function topLayer(): Element | undefined {
  for (const layer of open) if (!layer.isConnected) open.delete(layer);
  return [...open].at(-1);
}

/** `surface` is open, over every layer open before it; Esc on it calls
 *  `onEscape`, when given. Once per surface: again leaves its place as it is. */
export function openLayer(surface: Element, onEscape?: () => void): void {
  topLayer();
  open.add(surface);
  if (onEscape) escapes.set(surface, onEscape);
}

/** Whether a layer opened over `layer`, Radix not knowing it yet: then the Esc
 *  `layer` heard is that one's, and it gets it (a dialog closes; a menu,
 *  popover or select list, whose Esc is Radix's own, lets it go). */
export function escapeAbove(layer: Element): boolean {
  const top = topLayer();
  if (!top || top === layer) return false;
  escapes.get(top)?.();
  return true;
}

/** `el`, or the opener of the layer it sits in once that layer hands over. */
export function openerOf(el: Element | null): Element | null {
  const layer = el?.closest('[data-layer]');
  return layer && openers.has(layer) ? (openers.get(layer) ?? null) : el;
}

/** From now on `layer` hands over to `opener`, or to the opener of the layer
 *  `opener` sits in (a menu opened from a popover's row hands over to what
 *  opened the popover). */
export function handOver(layer: Element, opener: Element | null): void {
  openers.set(layer, openerOf(opener));
}

const TriggerContext = React.createContext<{ current: Element | null } | null>(null);

/** Around a Radix root whose content returns focus to its trigger (a dropdown
 *  menu, a popover): lets the content name that trigger as its opener, since a
 *  pointer press opens a dropdown without focusing it. */
export function LayerRoot({ children }: { children: React.ReactNode }) {
  const trigger = React.useRef<Element | null>(null);
  return <TriggerContext.Provider value={trigger}>{children}</TriggerContext.Provider>;
}

/** Sets `ref` to `el`; returns the cleanup a React 19 callback ref gave back. */
function setRef<T>(ref: React.Ref<T> | undefined, el: T | null): (() => void) | undefined {
  if (typeof ref === 'function') {
    const cleanup = ref(el);
    return typeof cleanup === 'function' ? cleanup : undefined;
  }
  if (ref) ref.current = el;
  return undefined;
}

/** Passes `el` on to `ref` from a ref callback, returning the callback's
 *  cleanup: `ref`'s own when it gave one, else one that clears it to null, as
 *  React would. (A caller that still detaches with null just passes it on.) */
function chain<T>(ref: React.Ref<T> | undefined, el: T | null) {
  const cleanup = setRef(ref, el);
  if (el === null) return undefined;
  return cleanup ?? (() => void setRef(ref, null));
}

/** The trigger's ref, kept for its `LayerRoot` and passed on to `ref`. */
export function useLayerTrigger<T extends Element>(ref: React.Ref<T> | undefined) {
  const trigger = React.useContext(TriggerContext);
  return React.useCallback(
    (el: T | null) => {
      if (trigger) trigger.current = el;
      const detach = chain(ref, el);
      return (
        detach &&
        (() => {
          if (trigger?.current === el) trigger.current = null;
          detach();
        })
      );
    },
    [trigger, ref],
  );
}

/**
 * A menu's, popover's or select's content props: the layer mark, and a ref
 * (passed on to `ref`) that records the opener as the surface mounts: the
 * trigger (`own`, else the `LayerRoot`'s) when there is one, else what has the
 * focus, and puts the layer on top (`openLayer`). React sets it in its commit,
 * before Radix's focus scope moves the focus in from an effect. (Not in `onOpenAutoFocus`: Radix keeps that private
 * on menu contents, and a submenu's overrides any caller's.) Once per surface:
 * a ref that changes identity re-runs on the same element, by then focused.
 */
export function useLayerContent<T extends Element>(
  ref: React.Ref<T> | undefined,
  own?: React.RefObject<Element | null>,
) {
  const root = React.useContext(TriggerContext);
  const trigger = own ?? root;
  const record = React.useCallback(
    (el: T | null) => {
      if (el && !openers.has(el)) {
        handOver(el, trigger?.current ?? document.activeElement);
        openLayer(el);
      }
      return chain(ref, el);
    },
    [trigger, ref],
  );
  return { ...LAYER_ATTR, ref: record };
}
