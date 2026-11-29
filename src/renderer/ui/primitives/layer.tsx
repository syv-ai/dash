import * as React from 'react';

/*
 * Where focus goes back to when a dialog closes. A dialog keeps what had the
 * focus as it opened, but that can sit in a layer that is going away: a menu
 * or popover whose row opened it, or a confirm still fading out. Each such
 * layer hands over to its own opener, recorded here, keyed by the layer's
 * surface (marked `data-layer`): a menu or popover from the moment it opens,
 * a dialog from the moment its close starts.
 */

const openers = new WeakMap<Element, Element | null>();

/** Every surface that can hand focus over carries it. */
export const LAYER_ATTR = { 'data-layer': '' } as const;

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

function setRef<T>(ref: React.Ref<T> | undefined, el: T | null): void {
  if (typeof ref === 'function') ref(el);
  else if (ref) ref.current = el;
}

/** The trigger's ref, kept for its `LayerRoot` and passed on to `ref`. */
export function useLayerTrigger<T extends Element>(ref: React.Ref<T> | undefined) {
  const trigger = React.useContext(TriggerContext);
  return React.useCallback(
    (el: T | null) => {
      if (trigger) trigger.current = el;
      setRef(ref, el);
    },
    [trigger, ref],
  );
}

/**
 * A menu's or popover's content props: the layer mark, and a ref (passed on to
 * `ref`) that records the opener as the surface mounts: the trigger when the
 * root has one, else what has the focus. React sets it in its commit, before
 * Radix's focus scope moves the focus in from an effect. (Not in
 * `onOpenAutoFocus`: Radix keeps that private on menu contents, and a
 * submenu's overrides any caller's.)
 */
export function useLayerContent<T extends Element>(ref: React.Ref<T> | undefined) {
  const trigger = React.useContext(TriggerContext);
  const record = React.useCallback(
    (el: T | null) => {
      if (el) handOver(el, trigger?.current ?? document.activeElement);
      setRef(ref, el);
    },
    [trigger, ref],
  );
  return { ...LAYER_ATTR, ref: record };
}
