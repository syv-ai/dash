import type { IDisposable, editor as monacoEditor } from 'monaco-editor';
import {
  createSignal,
  createTrackedZones,
  type Page,
  type Signal,
  type ZoneTarget,
} from '@renderer/features/editor';
import { EASE, MOTION_MS } from '@renderer/lib';
import type { DiffComment, FileComment, LineComment } from '@shared/diffComments';
import type { ComposeTarget } from '@renderer/features/editor';

/** A bubble's fade (in as it opens, out as it folds), inside the editor's
 *  view zone that grows over `MOTION_MS.slow`. */
const BUBBLE_FADE = `opacity ${MOTION_MS.calm}ms ${EASE.settle}`;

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
  /** Its oldest comment's id: the group is the same one wherever typing
   *  moves its lines, so its zone, its fold and its bubble's node stay (a
   *  moved comment never replays its entrance). */
  key: string;
  /** Its comments' first line; `FILE_ANCHOR` for the comments on the whole file. */
  anchorLine: number;
  comments: DiffComment[];
}

/** Where the comments on the whole file sit: above the first line, ahead of
 *  a bubble on it. */
export const FILE_ANCHOR = 0;

/** The group of comments on the whole file: no tail, gutter icon, band or fold. */
export const isFileGroup = (g: Pick<ViewzoneGroup, 'anchorLine'>): boolean =>
  g.anchorLine === FILE_ANCHOR;

/** A zone's place among those after its line: the file's group's first. */
const ordinalOf = (anchorLine: number): number | undefined =>
  anchorLine === FILE_ANCHOR ? 0 : undefined;

const older = <C extends DiffComment>(a: C, b: C): C =>
  a.createdAt < b.createdAt || (a.createdAt === b.createdAt && a.id < b.id) ? a : b;

/** One group per IDENTICAL (startLine, endLine), in line order: a partial
 *  overlap does not stack. */
export function anchorGroups(live: readonly LineComment[]): ViewzoneGroup[] {
  const byLines = new Map<string, LineComment[]>();
  for (const c of live) {
    const lines = `${c.startLine}:${c.endLine}`;
    const list = byLines.get(lines);
    if (list) list.push(c);
    else byLines.set(lines, [c]);
  }
  return [...byLines.values()]
    .map((comments) => ({
      key: comments.reduce(older).id,
      anchorLine: comments[0]!.startLine,
      comments,
    }))
    .sort((a, b) => a.anchorLine - b.anchorLine);
}

/** Every bubble group of a file: its comments on the whole file in one
 *  group ahead of the rest, then those on lines (`anchorGroups`). */
export function zoneGroups(
  onFile: readonly FileComment[],
  live: readonly LineComment[],
): ViewzoneGroup[] {
  const groups = anchorGroups(live);
  if (onFile.length === 0) return groups;
  return [
    { key: onFile.reduce(older).id, anchorLine: FILE_ANCHOR, comments: [...onFile] },
    ...groups,
  ];
}

/** The line a bubble's zone sits after: the one above its first line (0: above the file's first). */
export const zoneAfter = (firstLine: number): number => Math.max(0, firstLine - 1);

/** A fresh draft's zone key: a zone of its own. (An edit's draft rides on
 *  its comment's group's zone, so the two crossfade in place.) */
export function draftKey(range: ComposeTarget | null): string | null {
  if (!range) return null;
  return range === 'file' ? 'draft:file' : `draft:${range.start}:${range.end}`;
}

/** The line a fresh draft's zone sits after. */
const draftAnchor = (range: ComposeTarget): number =>
  range === 'file' ? FILE_ANCHOR : range.start;

/** What the zones reserve room for, as of the render now in the page. */
export interface ZoneWants {
  groups: readonly ViewzoneGroup[];
  /** The composer's lines (or the whole file), or null while it is closed. */
  pendingRange: ComposeTarget | null;
  /** The comment the composer edits, or null for a fresh one. */
  editingId: string | null;
  /** The comments are anchored to line numbers, not to the text (a commit's,
   *  a PR's): typing above one leaves it on its line. */
  anchored: boolean;
}

// ease-in-out cubic. Pairs with the CSS opacity transition on the bubble wrapper.
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** The parts of a bubble's overlay: its wrapper (the zone's box), the bubble
 *  inside it (measured, faded with the zone's height) and an edit's draft. */
const WRAPPER = 'wrapper';
const INNER = 'inner';
const DRAFT = 'draft';

/**
 * The room under a pane's comment bubbles: one tracked zone above each anchor line, as tall
 * as its bubble, tweened on entrance, collapse and edit swaps, and handed from a draft to
 * the comment it becomes. Lives for the pane; `attach`ed to each widget.
 */
export function createViewzones(page: Pick<Page, 'observe' | 'spacer'>) {
  /** The groups folded to their gutter icon. */
  const collapsed: Signal<ReadonlySet<string>> = createSignal<ReadonlySet<string>>(new Set());
  /** Counts the editor's scrolls, layouts and zone moves: what is drawn
   *  from its geometry reads it again. */
  const layout = createSignal(0);
  const bump = () => layout.set(layout.get() + 1);

  const zones = createTrackedZones(page);
  let listeners: IDisposable[] = [];
  let wants: ZoneWants = { groups: [], pendingRange: null, editingId: null, anchored: false };

  const animations = new Map<string, number>();
  /** Zones that took a just-removed one's place: their bubble shows at once. */
  const handedOver = new Set<string>();
  let wasEditing = new Set<string>();

  const fullHeight = (key: string) =>
    (zones.measured(INNER, key) ?? INITIAL_BUBBLE_HEIGHT_PX) + PAD_PX;

  const place = (key: string) => {
    const wrapper = zones.element(WRAPPER, key);
    const { top, height } = zones.box(key);
    if (wrapper && top !== undefined && height !== undefined) {
      // The wrapper covers the zone's box; the inner div sits inside its pads.
      wrapper.style.top = `${top}px`;
      wrapper.style.height = `${height}px`;
    }
    const inner = zones.element(INNER, key);
    if (inner && height !== undefined) {
      const full = fullHeight(key);
      inner.style.opacity = String(full > 0 ? Math.max(0, Math.min(1, height / full)) : 0);
    }
    if (inner && handedOver.delete(key)) showAtOnce(inner);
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

  const animateHeight = (key: string, from: number, to: number) => {
    cancelAnimation(key);
    const start = performance.now();
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / MOTION_MS.slow);
      zones.resize(key, Math.round(from + (to - from) * ease(progress)));
      // layoutZone() doesn't reliably fire onDidLayoutChange: say so each
      // frame, so what is drawn beside the zone follows it.
      bump();
      if (progress < 1) animations.set(key, requestAnimationFrame(tick));
      else animations.delete(key);
    };
    animations.set(key, requestAnimationFrame(tick));
  };

  const sync = () => {
    const { groups, pendingRange, editingId } = wants;
    const fresh = draftKey(pendingRange);
    const targets = new Map<string, ZoneTarget & { isDraft: boolean }>();
    // The group whose comment is being edited fits the taller of its bubble
    // and the draft crossfading over it.
    const editing = new Set<string>();
    for (const group of groups) {
      const isEditing = !!editingId && group.comments.some((c) => c.id === editingId);
      if (isEditing) editing.add(group.key);
      const bubble = zones.measured(INNER, group.key) ?? INITIAL_BUBBLE_HEIGHT_PX;
      const draft = isEditing ? (zones.measured(DRAFT, group.key) ?? INITIAL_DRAFT_HEIGHT_PX) : 0;
      targets.set(group.key, {
        key: group.key,
        afterLineNumber: zoneAfter(group.anchorLine),
        ordinal: ordinalOf(group.anchorLine),
        height: collapsed.get().has(group.key) ? 0 : Math.max(bubble, draft) + PAD_PX,
        isDraft: false,
      });
    }
    // A fresh draft (no editingId) has a zone of its own; an edit's rides on
    // its group's.
    if (pendingRange && fresh && !editingId) {
      targets.set(fresh, {
        key: fresh,
        afterLineNumber: zoneAfter(draftAnchor(pendingRange)),
        ordinal: ordinalOf(draftAnchor(pendingRange)),
        height: (zones.measured(INNER, fresh) ?? INITIAL_DRAFT_HEIGHT_PX) + PAD_PX,
        isDraft: true,
      });
    }

    for (const key of [...animations.keys()]) if (!targets.has(key)) cancelAnimation(key);
    for (const key of [...handedOver]) if (!targets.has(key)) handedOver.delete(key);
    // Which zones exist, and after which line. A draft shows at full height
    // (typing into an animating box feels broken). A new persisted zone
    // starts at 0 and tweens up (its entrance) UNLESS it takes a just-removed
    // one's line: it starts at that one's height, so a draft → persisted swap
    // on submit doesn't replay the entrance, nor an edit's swaps flash the
    // lines above.
    const tookOver = zones.set([...targets.values()], (target, replaced) => {
      const { isDraft } = targets.get(target.key)!;
      return replaced?.height ?? (isDraft ? target.height : 0);
    });
    // Its bubble shows at once, or the bubble about to mount on it does.
    for (const key of tookOver) {
      handedOver.add(key);
      place(key);
    }

    // Did a group's editing flip in this pass? That swap tweens too.
    const flipped = new Set<string>();
    for (const key of editing) if (!wasEditing.has(key)) flipped.add(key);
    for (const key of wasEditing) if (!editing.has(key)) flipped.add(key);
    wasEditing = editing;

    // Heights. Three changes tween: the entrance (0 → full), a collapse
    // toggle (full ↔ 0) and an edit ↔ read-only swap. The rest snap.
    for (const target of targets.values()) {
      const current = zones.heightOf(target.key);
      if (current === undefined || current === target.height) continue;
      const entranceOrCollapse = current === 0 || target.height === 0;
      const tween =
        (entranceOrCollapse || flipped.has(target.key)) &&
        Math.abs(current - target.height) > 24 &&
        !target.isDraft;
      if (tween) animateHeight(target.key, current, target.height);
      else zones.resize(target.key, target.height);
    }
  };

  return {
    collapsed,
    layout,

    toggle(key: string): void {
      const next = new Set(collapsed.get());
      if (!next.delete(key)) next.add(key);
      collapsed.set(next);
      sync();
    },

    /** Reserve room on this widget from now on. */
    attach(next: monacoEditor.ICodeEditor): void {
      zones.attach(next, place);
      // What is drawn from the editor's geometry follows its scrolls and
      // layouts; a content-size change is every zone height change.
      listeners = [
        next.onDidScrollChange(bump),
        next.onDidLayoutChange(bump),
        next.onDidContentSizeChange(bump),
        // An edit above an anchored comment (a PR's draft on the working
        // file) leaves it on its line: so its zone. A comment that moves
        // with the text has its zone moved with it (`show`).
        next.onDidChangeModelContent(() => {
          if (wants.anchored && wants.groups.length > 0) zones.settle();
        }),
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
      zones.detach();
      handedOver.clear();
      wasEditing = new Set();
      for (const listener of listeners) listener.dispose();
      listeners = [];
    },

    /** A bubble's wrapper, as a ref: moved onto its zone. */
    wrapperRef: (key: string) => zones.ref(WRAPPER, key),

    /** A bubble's inner box, as a ref: what is measured, and what fades with
     *  the zone's height. */
    innerRef: (key: string) => zones.ref(INNER, key, sync),

    /** An edit's draft box, as a ref, measured beside its group's bubble:
     *  its height is known before the zones next sync, so it never overflows
     *  a frame. */
    draftRef: (key: string) => zones.ref(DRAFT, key, sync),
  };
}
