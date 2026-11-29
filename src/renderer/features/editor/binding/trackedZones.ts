import type { editor as monacoEditor } from 'monaco-editor';

/** What a binding needs from the page its widget is in: a test hands in its own. */
export interface Page {
  /** `onHeight` with the element's content height, now and as it changes. */
  observe(el: HTMLElement, onHeight: (px: number) => void): () => void;
  /** The empty node Monaco puts in a zone. */
  spacer(): HTMLElement;
  /** The pointer anywhere in the window, also outside the widget (a drag). */
  onPointer(event: 'mousemove' | 'mouseup', listener: (e: MouseEvent) => void): () => void;
}

/** A zone to hold: under which line, and how tall when it is new. */
export interface ZoneTarget {
  key: string;
  afterLineNumber: number;
  height: number;
}

/** Where a zone is: `top` and `height` as Monaco's layout pass last put them
 *  (the one moment its pixels are known in sync with what is painted). */
export interface ZoneBox {
  top: number | undefined;
  height: number | undefined;
}

type Ref = (el: HTMLElement | null) => void;

/**
 * Monaco view zones by key, with what is drawn over them: empty room under a
 * line, and an overlay outside Monaco's DOM (React's) kept on that room from
 * Monaco's layout callbacks. The pattern of VSCode's editor/contrib/zoneWidget
 * and Theia's monaco-editor-zone-widget: the zone reserves the space, the
 * overlay tracks it (sidesteps the stale getTopForLineNumber() while a
 * height moves).
 *
 * It holds the zones (`set`, `resize`), their boxes, the overlay's elements
 * by part (`ref`: the same function each render, measured on request) and
 * tells `place` when a key's box or elements changed. What a zone's height
 * is, and how it gets there, is the caller's.
 */
export function createTrackedZones(page: Pick<Page, 'observe' | 'spacer'>) {
  let editor: monacoEditor.ICodeEditor | null = null;
  let place: (key: string) => void = () => {};
  const zones = new Map<string, { id: string; zone: monacoEditor.IViewZone }>();
  const boxes = new Map<string, ZoneBox>();
  // By part and key (`name`): the overlay's elements in the page, their
  // refs, their measured heights and how to stop measuring.
  const name = (part: string, key: string) => `${key}\0${part}`;
  const keyOf = (named: string) => named.slice(0, named.indexOf('\0'));
  const elements = new Map<string, HTMLElement>();
  const refs = new Map<string, Ref>();
  const measured = new Map<string, number>();
  const unobserve = new Map<string, () => void>();

  const boxOf = (key: string): ZoneBox => {
    let box = boxes.get(key);
    if (!box) boxes.set(key, (box = { top: undefined, height: undefined }));
    return box;
  };

  return {
    /** Hold zones on this widget from now on; `onPlace` is told each key
     *  whose box or elements changed. */
    attach(next: monacoEditor.ICodeEditor, onPlace: (key: string) => void): void {
      editor = next;
      place = onPlace;
    },

    /** Take every zone off the widget and let go of it. The overlay's
     *  elements stay: they are the page's, and the next widget's. */
    detach(): void {
      editor?.changeViewZones((accessor) => {
        for (const { id } of zones.values()) accessor.removeZone(id);
      });
      zones.clear();
      boxes.clear();
      editor = null;
    },

    /**
     * Hold exactly these zones: the others go, a new one comes in at
     * `startHeight` of it, and one whose line moved follows it. A zone that
     * takes the line of one removed in the same pass is handed that one's
     * box (`replaced`), and starts placed there instead of after Monaco's
     * first layout of it. Returns the keys that took a box over. Heights of
     * zones already held are `resize`'s. Nothing to change touches nothing.
     */
    set(
      targets: readonly ZoneTarget[],
      startHeight: (target: ZoneTarget, replaced: ZoneBox | undefined) => number = (t) => t.height,
    ): string[] {
      if (!editor) return [];
      const wanted = new Map(targets.map((t) => [t.key, t]));
      const tookOver: string[] = [];
      const settled =
        zones.size === wanted.size &&
        targets.every((t) => zones.get(t.key)?.zone.afterLineNumber === t.afterLineNumber);
      if (!settled) {
        editor.changeViewZones((accessor) => {
          const removed = new Map<number, ZoneBox>();
          for (const [key, entry] of zones) {
            if (wanted.has(key)) continue;
            removed.set(entry.zone.afterLineNumber, {
              top: boxes.get(key)?.top,
              height: entry.zone.heightInPx ?? 0,
            });
            accessor.removeZone(entry.id);
            zones.delete(key);
            boxes.delete(key);
          }
          for (const target of targets) {
            const { key, afterLineNumber } = target;
            const held = zones.get(key);
            if (held) {
              // The code shifted under it.
              if (held.zone.afterLineNumber !== afterLineNumber) {
                held.zone.afterLineNumber = afterLineNumber;
                accessor.layoutZone(held.id);
              }
              continue;
            }
            const replaced = removed.get(afterLineNumber);
            removed.delete(afterLineNumber);
            const heightInPx = startHeight(target, replaced);
            const zone: monacoEditor.IViewZone = {
              afterLineNumber,
              heightInPx,
              domNode: page.spacer(),
              onDomNodeTop: (top) => {
                boxOf(key).top = top;
                place(key);
              },
              onComputedHeight: (height) => {
                boxOf(key).height = height;
                place(key);
              },
            };
            zones.set(key, { id: accessor.addZone(zone), zone });
            if (replaced?.top !== undefined) {
              boxes.set(key, { top: replaced.top, height: heightInPx });
              place(key);
              tookOver.push(key);
            }
          }
        });
      }
      // What is no longer held and no longer in the page is forgotten.
      for (const named of [...refs.keys()]) if (!wanted.has(keyOf(named))) refs.delete(named);
      for (const named of [...measured.keys()]) {
        if (!wanted.has(keyOf(named)) && !elements.has(named)) measured.delete(named);
      }
      return tookOver;
    },

    /** Put every zone back under the line held for it. Monaco moves a zone
     *  with the lines typed above it; what is anchored to a line number, not
     *  to the text, has not moved. */
    settle(): void {
      if (zones.size === 0) return;
      editor?.changeViewZones((accessor) => {
        for (const { id } of zones.values()) accessor.layoutZone(id);
      });
    },

    has: (key: string): boolean => zones.has(key),

    /** A held zone's height as last set; undefined for none. */
    heightOf: (key: string): number | undefined => zones.get(key)?.zone.heightInPx,

    /** Make a held zone `px` tall. */
    resize(key: string, px: number): void {
      const entry = zones.get(key);
      if (!entry || entry.zone.heightInPx === px) return;
      entry.zone.heightInPx = px;
      editor?.changeViewZones((accessor) => accessor.layoutZone(entry.id));
    },

    /** Where Monaco last put `key`'s zone. */
    box: (key: string): ZoneBox => boxes.get(key) ?? { top: undefined, height: undefined },

    /** `part` of `key`'s overlay while it is in the page. */
    element: (part: string, key: string): HTMLElement | undefined => elements.get(name(part, key)),

    /** `part` of `key`'s overlay as last measured. */
    measured: (part: string, key: string): number | undefined => measured.get(name(part, key)),

    /**
     * `part` of `key`'s overlay, as a ref: one function per part and key,
     * the same each render (React calls a new one with null and then the
     * node, on every render). The element is held while in the page, placed
     * as it arrives, and with `onHeight` measured: told each new height.
     */
    ref(part: string, key: string, onHeight?: (px: number) => void): Ref {
      const named = name(part, key);
      let ref = refs.get(named);
      if (!ref) {
        ref = (el) => {
          unobserve.get(named)?.();
          unobserve.delete(named);
          if (!el) {
            elements.delete(named);
            return;
          }
          elements.set(named, el);
          place(key);
          if (!onHeight) return;
          unobserve.set(
            named,
            page.observe(el, (px) => {
              if (measured.get(named) === px) return;
              measured.set(named, px);
              onHeight(px);
            }),
          );
        };
        refs.set(named, ref);
      }
      return ref;
    },
  };
}

export type TrackedZones = ReturnType<typeof createTrackedZones>;
