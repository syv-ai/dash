import type { RailLineChange } from '../../editor/railMarks';
import type { EditorExtension } from '../EditorController';
import { createSignal, type Signal } from '../signal';

/** What the review rail is laid out from. */
export interface RailGeometry {
  /** The editor's box. */
  height: number;
  /** Its content's height (wrapping, view zones, folded regions all move lines). */
  contentHeight: number;
  /** The diff's changes, recomputed by Monaco on every edit and model swap. */
  lineChanges: readonly RailLineChange[];
}

export interface RailExtension extends EditorExtension<unknown> {
  /** Null while no widget is mounted. */
  geometry: Signal<RailGeometry | null>;
}

const NO_CHANGES: readonly RailLineChange[] = [];

/** Follows the editor's box, its content's height and the diff's changes,
 *  for `ReviewRail` to place its bars. */
export function railExtension(): RailExtension {
  const geometry = createSignal<RailGeometry | null>(null);
  return {
    geometry,
    attach({ diff, modified }) {
      let lineChanges: readonly RailLineChange[] = NO_CHANGES;
      const measure = () => {
        const height = modified.getLayoutInfo().height;
        const contentHeight = modified.getScrollHeight();
        const now = geometry.get();
        if (
          now?.height === height &&
          now.contentHeight === contentHeight &&
          now.lineChanges === lineChanges
        )
          return;
        geometry.set({ height, contentHeight, lineChanges });
      };
      const readChanges = () => {
        lineChanges = diff.getLineChanges() ?? NO_CHANGES;
        measure();
      };
      readChanges();
      const subs = [
        modified.onDidLayoutChange(measure),
        modified.onDidContentSizeChange(measure),
        modified.onDidChangeModel(measure),
        diff.onDidUpdateDiff(readChanges),
      ];
      return {
        dispose() {
          for (const sub of subs) sub.dispose();
          geometry.set(null);
        },
      };
    },
  };
}
