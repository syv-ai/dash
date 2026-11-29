import { EASE, MOTION_MS } from '@renderer/lib';

/** A bubble's fade (in as it opens, out as it folds), inside the editor's
 *  view zone that grows over `MOTION_MS.slow` (`viewzones`). */
export const BUBBLE_FADE = `opacity ${MOTION_MS.calm}ms ${EASE.settle}`;
