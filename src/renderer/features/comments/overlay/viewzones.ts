import type { IDisposable, editor as monacoEditor } from 'monaco-editor';
import { createSignal, type Signal } from '@renderer/features/editor';
import { MOTION_MS } from '@renderer/lib';
import { BUBBLE_FADE } from '../bubbleFade';
import type { LineRange, LiveComment } from '../types';

// Vertical padding inside the viewzone — asymmetric so the bubble sits closer
// to the code line above than to the anchor line below (the tail dangles into
// the lower pad, so it earns the extra space). Exported because CommentOverlay
// positions the bubble's inner div with the same top pad.
export const VIEWZONE_TOP_PAD_PX = 8;
const VIEWZONE_BOTTOM_PAD_PX = 16;
const PAD_PX = VIEWZONE_TOP_PAD_PX + VIEWZONE_BOTTOM_PAD_PX;
// A zone's height before its bubble is measured: close enough that the first
// paint barely shifts.
const INITIAL_BUBBLE_HEIGHT_PX = 96;
const INITIAL_DRAFT_HEIGHT_PX = 130;

export interface ViewzoneGroup {
  /** Stable key — same (startLine, endLine) → same key across renders. */
  key: string;
  anchorLine: number;
  comments: LiveComment[];
}

/** One group per IDENTICAL (startLine, endLine), in line order: a partial
 *  overlap does not stack. */
export function anchorGroups(live: readonly LiveComment[]): ViewzoneGroup[] {
  const byKey = new Map<string, LiveComment[]>();
  for (const c of live) {
    const key = `${c.startLine}:${c.endLine}`;
    const list = byKey.get(key);
    if (list) list.push(c);
    else byKey.set(key, [c]);
  }
  return [...byKey]
    .map(([key, comments]) => ({ key, anchorLine: comments[0]!.startLine, comments }))
    .sort((a, b) => a.anchorLine - b.anchorLine);
}

/** The composer's zone key. An edit reuses its comment's group key, so the
 *  draft takes the persisted zone over (no remove and add, no flash); a
 *  fresh one gets a zone of its own. */
export function draftKey(range: LineRange | null, editingId: string | null): string | null {
  if (!range) return null;
  return editingId ? `${range.start}:${range.end}` : `draft:${range.start}:${range.end}`;
}

/** What the zones reserve room for, as of the render now in the page. */
export interface ZoneWants {
  groups: readonly ViewzoneGroup[];
  /** The composer's lines, or null while it is closed. */
  pendingRange: LineRange | null;
  /** The comment the composer edits, or null for a fresh one. */
  editingId: string | null;
}

/** What the zones need from the page: a test hands in its own. */
export interface ZoneDeps {
  /** `onHeight` with the element's content height, now and as it changes. */
  observe(el: HTMLElement, onHeight: (px: number) => void): () => void;
  /** The empty node Monaco puts in a zone. */
  spacer(): HTMLElement;
}

type ZoneEntry = { id: string; zone: monacoEditor.IViewZone };

// ease-in-out cubic — symmetric, gentle at both ends. Pairs with the CSS
// opacity transition on the bubble wrapper.
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/**
 * The Monaco view zones under a pane's comment bubbles: empty room reserved
 * above each anchor line, as tall as the bubble measured there, tweened on
 * the entrance, collapse and edit swaps; and the bubbles (React overlays
 * outside Monaco's DOM, `CommentOverlay`) moved onto their zones from
 * Monaco's layout callbacks. Lives for the pane; `attach`ed to each widget.
 *
 * Same pattern as VSCode's editor/contrib/zoneWidget and Theia's
 * monaco-editor-zone-widget: the zone reserves the space, an overlay tracks
 * it via the layout callbacks (sidesteps the stale getTopForLineNumber()
 * race during the tweens).
 */
export function createViewzones(deps: ZoneDeps) {
  /** The groups folded to their gutter icon. */
  const collapsed: Signal<ReadonlySet<string>> = createSignal<ReadonlySet<string>>(new Set());
  /** Counts the editor's scrolls, layouts and zone moves: what is drawn
   *  from its geometry reads it again. */
  const layout = createSignal(0);
  const bump = () => layout.set(layout.get() + 1);

  let editor: monacoEditor.ICodeEditor | null = null;
  let listeners: IDisposable[] = [];
  let wants: ZoneWants = { groups: [], pendingRange: null, editingId: null };

  const measured = new Map<string, number>();
  const unobserve = new Map<string, () => void>();
  const zones = new Map<string, ZoneEntry>();
  // Where Monaco's layout pass put each zone: the one moment its pixels are
  // known in sync with what is painted.
  const tops = new Map<string, number>();
  const heights = new Map<string, number>();
  const wrappers = new Map<string, HTMLElement>();
  const inners = new Map<string, HTMLElement>();
  /** requestAnimationFrame ids of the height tweens, by key. */
  const animations = new Map<string, number>();
  /** Zones that took a just-removed one's place: their bubble shows at once. */
  const handedOver = new Set<string>();
  let wasEditing = new Set<string>();

  const fullHeight = (key: string) => (measured.get(key) ?? INITIAL_BUBBLE_HEIGHT_PX) + PAD_PX;

  const place = (key: string) => {
    const wrapper = wrappers.get(key);
    const top = tops.get(key);
    const height = heights.get(key);
    if (wrapper && top !== undefined && height !== undefined) {
      // The wrapper covers the zone's box; the inner div sits inside its pads.
      wrapper.style.top = `${top}px`;
      wrapper.style.height = `${height}px`;
    }
    const inner = inners.get(key);
    if (inner && height !== undefined) {
      const full = fullHeight(key);
      inner.style.opacity = String(full > 0 ? Math.max(0, Math.min(1, height / full)) : 0);
    }
  };

  /** The previous bubble stood here at full opacity: the new one takes its
   *  spot at full opacity, no fade from zero. */
  const showAtOnce = (inner: HTMLElement) => {
    const transition = inner.style.transition;
    inner.style.transition = 'none';
    inner.style.opacity = '1';
    // A reflow, so the write lands before the transition is back; else the
    // browser collapses both writes and animates anyway.
    void inner.offsetHeight;
    inner.style.transition = transition || BUBBLE_FADE;
  };

  const cancelAnimation = (key: string) => {
    const frame = animations.get(key);
    if (frame === undefined) return;
    cancelAnimationFrame(frame);
    animations.delete(key);
  };

  const layoutZone = (entry: ZoneEntry) =>
    editor?.changeViewZones((accessor) => accessor.layoutZone(entry.id));

  const animateHeight = (key: string, from: number, to: number) => {
    cancelAnimation(key);
    const start = performance.now();
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / MOTION_MS.slow);
      const entry = zones.get(key);
      if (!entry) {
        animations.delete(key);
        return;
      }
      entry.zone.heightInPx = Math.round(from + (to - from) * ease(progress));
      layoutZone(entry);
      // layoutZone() doesn't reliably fire onDidLayoutChange: say so each
      // frame, so what is drawn beside the zone follows it.
      bump();
      if (progress < 1) animations.set(key, requestAnimationFrame(tick));
      else animations.delete(key);
    };
    animations.set(key, requestAnimationFrame(tick));
  };

  const sync = () => {
    if (!editor) return;
    const { groups, pendingRange, editingId } = wants;
    const fresh = draftKey(pendingRange, editingId);
    type Target = { key: string; afterLineNumber: number; height: number; isDraft: boolean };
    const targets = new Map<string, Target>();
    // The group whose comment is being edited fits the taller of its bubble
    // and the draft crossfading over it.
    const editing = new Set<string>();
    for (const group of groups) {
      const isEditing = !!editingId && group.comments.some((c) => c.id === editingId);
      if (isEditing) editing.add(group.key);
      const bubble = measured.get(group.key) ?? INITIAL_BUBBLE_HEIGHT_PX;
      const draft = isEditing ? (measured.get(`${group.key}@draft`) ?? INITIAL_DRAFT_HEIGHT_PX) : 0;
      targets.set(group.key, {
        key: group.key,
        afterLineNumber: Math.max(0, group.anchorLine - 1),
        height: collapsed.get().has(group.key) ? 0 : Math.max(bubble, draft) + PAD_PX,
        isDraft: false,
      });
    }
    // A fresh draft (no editingId) has a zone of its own; an edit's rides on
    // its group's.
    if (pendingRange && fresh && !editingId) {
      targets.set(fresh, {
        key: fresh,
        afterLineNumber: Math.max(0, pendingRange.start - 1),
        height: (measured.get(fresh) ?? INITIAL_DRAFT_HEIGHT_PX) + PAD_PX,
        isDraft: true,
      });
    }

    // Which zones exist, and after which line. A new persisted zone starts at
    // 0 and tweens up (its entrance) UNLESS a zone on the same line was just
    // removed in this pass: it takes over that one's height, so a draft →
    // persisted swap on submit doesn't replay the entrance.
    editor.changeViewZones((accessor) => {
      const handoffHeights = new Map<number, number>();
      const handoffTops = new Map<number, number>();
      for (const [key, entry] of zones) {
        if (targets.has(key)) continue;
        handoffHeights.set(entry.zone.afterLineNumber, entry.zone.heightInPx ?? 0);
        const top = tops.get(key);
        if (top !== undefined) handoffTops.set(entry.zone.afterLineNumber, top);
        accessor.removeZone(entry.id);
        zones.delete(key);
        tops.delete(key);
        heights.delete(key);
        handedOver.delete(key);
        cancelAnimation(key);
      }
      for (const target of targets.values()) {
        if (zones.has(target.key)) continue;
        const handoff = handoffHeights.get(target.afterLineNumber);
        const handoffTop = handoffTops.get(target.afterLineNumber);
        handoffHeights.delete(target.afterLineNumber);
        handoffTops.delete(target.afterLineNumber);
        // A draft shows at full height (typing into an animating box feels
        // broken); a persisted one takes the handoff, else tweens from 0.
        const startHeight = handoff ?? (target.isDraft ? target.height : 0);
        const key = target.key;
        const zone: monacoEditor.IViewZone = {
          afterLineNumber: target.afterLineNumber,
          heightInPx: startHeight,
          domNode: deps.spacer(),
          onDomNodeTop: (top) => {
            tops.set(key, top);
            place(key);
          },
          onComputedHeight: (height) => {
            heights.set(key, height);
            place(key);
          },
        };
        zones.set(key, { id: accessor.addZone(zone), zone });
        // Seeded from the zone it replaces (edit swaps: persisted → draft,
        // draft → persisted), so the new wrapper is placed from its first
        // frame instead of after Monaco's first onDomNodeTop: that gap
        // showed as the lines above flashing on a double-click to edit.
        if (handoffTop !== undefined) {
          tops.set(key, handoffTop);
          heights.set(key, startHeight);
          place(key);
          // Its bubble, or the bubble about to mount on it.
          const inner = inners.get(key);
          if (inner) showAtOnce(inner);
          else handedOver.add(key);
        }
      }
      // The code shifted under an existing zone.
      for (const target of targets.values()) {
        const entry = zones.get(target.key);
        if (entry && entry.zone.afterLineNumber !== target.afterLineNumber) {
          entry.zone.afterLineNumber = target.afterLineNumber;
          accessor.layoutZone(entry.id);
        }
      }
    });

    // Did a group's editing flip in this pass? That swap tweens too.
    const flipped = new Set<string>();
    for (const key of editing) if (!wasEditing.has(key)) flipped.add(key);
    for (const key of wasEditing) if (!editing.has(key)) flipped.add(key);
    wasEditing = editing;

    // Heights. Three changes tween: the entrance (0 → full), a collapse
    // toggle (full ↔ 0) and an edit ↔ read-only swap. The rest snap.
    for (const target of targets.values()) {
      const entry = zones.get(target.key);
      if (!entry) continue;
      const current = entry.zone.heightInPx ?? 0;
      if (current === target.height) continue;
      const entranceOrCollapse = current === 0 || target.height === 0;
      const tween =
        (entranceOrCollapse || flipped.has(target.key)) &&
        Math.abs(current - target.height) > 24 &&
        !target.isDraft;
      if (tween) {
        animateHeight(target.key, current, target.height);
      } else {
        entry.zone.heightInPx = target.height;
        layoutZone(entry);
      }
    }
  };

  /** One ref callback per key and part, the same function each render: React
   *  calls a new one with null and then the node, on every render. */
  const refs = new Map<string, (el: HTMLElement | null) => void>();
  const refFor = (part: string, key: string, register: (el: HTMLElement | null) => void) => {
    const name = `${part}\0${key}`;
    let ref = refs.get(name);
    if (!ref) refs.set(name, (ref = register));
    return ref;
  };

  /** Measure `el` as `key`'s content while it is in the page. */
  const measure = (key: string, el: HTMLElement | null) => {
    unobserve.get(key)?.();
    unobserve.delete(key);
    if (!el) return;
    unobserve.set(
      key,
      deps.observe(el, (px) => {
        if (measured.get(key) === px) return;
        measured.set(key, px);
        sync();
      }),
    );
  };

  return {
    collapsed,
    layout,

    /** Fold a group to its gutter icon, or open it again. */
    toggle(key: string): void {
      const next = new Set(collapsed.get());
      if (!next.delete(key)) next.add(key);
      collapsed.set(next);
      sync();
    },

    /** Reserve room on this widget from now on. */
    attach(next: monacoEditor.ICodeEditor): void {
      editor = next;
      // What is drawn from the editor's geometry follows its scrolls and
      // layouts; a content-size change is every zone height change.
      listeners = [
        next.onDidScrollChange(bump),
        next.onDidLayoutChange(bump),
        next.onDidContentSizeChange(bump),
      ];
    },

    /** What to reserve room for, once the render that draws it is in the
     *  page: the zones swap in the frame the bubbles do, so the editor never
     *  paints with a bubble gone and its room still reserved. */
    show(next: ZoneWants): void {
      wants = next;
      sync();
    },

    /** Take every zone off the widget and let go of it. */
    detach(): void {
      for (const key of [...animations.keys()]) cancelAnimation(key);
      editor?.changeViewZones((accessor) => {
        for (const entry of zones.values()) accessor.removeZone(entry.id);
      });
      zones.clear();
      tops.clear();
      heights.clear();
      handedOver.clear();
      wasEditing = new Set();
      for (const listener of listeners) listener.dispose();
      listeners = [];
      editor = null;
    },

    /** A bubble's wrapper, as a ref: moved onto its zone. */
    wrapperRef: (key: string) =>
      refFor('wrapper', key, (el) => {
        if (el) {
          wrappers.set(key, el);
          place(key);
        } else {
          wrappers.delete(key);
        }
      }),

    /** A bubble's inner box, as a ref: what is measured, and what fades with
     *  the zone's height. */
    innerRef: (key: string) =>
      refFor('inner', key, (el) => {
        measure(key, el);
        if (el) {
          inners.set(key, el);
          place(key);
          if (handedOver.delete(key)) showAtOnce(el);
        } else {
          inners.delete(key);
        }
      }),

    /** An edit's draft box, as a ref, measured beside its group's bubble:
     *  its height is known before the zones next sync, so it never overflows
     *  a frame. */
    draftRef: (key: string) => refFor('draft', key, (el) => measure(`${key}@draft`, el)),
  };
}

export type Viewzones = ReturnType<typeof createViewzones>;
