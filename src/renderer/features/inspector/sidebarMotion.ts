/** The sidebar mid-motion (the shell's planned motion): its content is held at
 *  `width` (px), first still (`held`: the layout paints), then while the
 *  panel's edge eases (`easing`), so the content clips rather than reflows.
 *  Between narrow and expanded it holds the expanded layout at the expanded
 *  width (the editor mounting clear, then fading in or out with the ease),
 *  the list split at `listPct` of it, as wide as the narrow column was (where
 *  it was, going narrow), so only the panel's edge and the editor move
 *  (PR-review log D258). Shown or hidden, it holds the layout it has, at its open width,
 *  the editor as it is (PR-review log D264). */
export interface SidebarMotion {
  width: number;
  to: 'expanded' | 'narrow' | 'shown' | 'hidden';
  phase: 'held' | 'easing';
  listPct?: number;
}
