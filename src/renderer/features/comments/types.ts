import type { DiffComment } from '@shared/types';

export type { DiffComment } from '@shared/types';

/** A DiffComment at its lines on its file's model now (`rangeTracker`):
 *  where the buffer's unsaved edits moved it. */
export type LiveComment = DiffComment;

export interface LineRange {
  start: number;
  end: number;
}

/** Color slot assigned to a comment for band + bubble rendering. Only used
 *  when comments partially overlap (share some but not all lines); same-
 *  anchor stacks reuse one shade. */
export type Shade = 1 | 2;

/** Per-row band rendering signature. '1' or '2' = one shade only; '12' = a
 *  row owned by both shades (renders a split linear-gradient). */
export type RowSignature = '1' | '2' | '12';
