/** How a file is opened in the editor: what a row's click, ⌥-click or menu
 *  asks for, and what the editor's tabs do with it. */
export interface OpenOptions {
  /** "Open in new pane": the group that isn't focused, splitting first if
   *  there is only one. */
  toSide?: boolean;
  /** Only add the tab; the group keeps its active file. */
  background?: boolean;
  /** Open in passing: take the group's preview tab instead of a new one. */
  preview?: boolean;
  /** With `preview`: close the preview instead when the focused group shows
   *  it already (a row's Space, which shows a file and hides it again). */
  toggle?: boolean;
  /** The keyboard goes into the editor with it (a row's Enter); Escape there comes back. */
  focus?: boolean;
  /** The file as it is on disk (a link's, `dashctl show`'s), where the view shows a commit's or a PR's version. */
  onDisk?: boolean;
  /** What the open is for, where that decides how a file with a rendered preview shows: its
   *  change or a place in it, both in the source, or as asked (`dashctl show`). Unset, as a file. */
  as?: 'change' | 'source' | 'rendered';
}
