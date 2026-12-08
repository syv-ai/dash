// lib's public surface: named re-exports only. A module outside lib
// imports from here (`@renderer/lib`), never from a file. Pure code only: no
// React, no store, no IPC.

export { cn } from './cn';
export { isFixPage } from '@shared/fixPages';
export type { FixPage } from '@shared/fixPages';
export { rankMatches, replaceToken } from './completion';
export { EASE, MOTION_MS, reducedMotion } from './motion';
export { pressKind } from './mousePress';
export { os, type Os } from './os';
export { errorText } from './errorText';
export { whenFramesSettle } from './framesSettled';
export { replaceEqualDeep } from './replaceEqualDeep';
export { tildePath } from './displayPath';
export {
  TTR_MEANING,
  formatCost,
  formatResetAt,
  formatResetTime,
  formatTokens,
  formatTokensPrecise,
  formatTtr,
  lineLabel,
  plural,
} from './format';
export {
  bindingFromEvent,
  chordFromEvent,
  chordKeys,
  chordText,
  formatBinding,
  getBindingKeys,
  isSubmitChord,
  matchesBinding,
  matchesChord,
  submitChord,
} from './keys';
export type { KeyBinding, KeyLike } from './keys';
export { nearestFocusable, nearestSurvivor, tabStopKey, treeKey } from './treeNav';
export type { TreeNode } from './treeNav';
export type { TextRange } from './textRange';
export { hslChannelsToHex } from './color';
export { heldAcrossRail } from './railCrossing';
export type { Held, PanelExtent } from './railCrossing';
