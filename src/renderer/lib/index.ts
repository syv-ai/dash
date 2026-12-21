// lib's public surface: named re-exports only. A module outside lib
// imports from here (`@renderer/lib`), never from a file. Pure code only: no
// React, no store, no IPC.

export { cn } from './cn';
export { cycleStep } from './cycle';
export { CursorBlink } from './cursorBlink';
export { isFixPage } from '@shared/fixPages';
export type { FixPage } from '@shared/fixPages';
export { rankMatches, replaceToken } from './completion';
export { describeHitCount, listFiles, searchFiles } from './fileSearch';
export { includeMatcher, isGlobQuery } from './fileGlob';
export type { FileHit, FileSearchResult } from './fileSearch';
export { stripHtmlTags } from '@shared/htmlText';
export { matchRanges, snippetAround } from '@shared/textMatch';
export type { MatchRange, Snippet } from '@shared/textMatch';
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
  chordFromEvent,
  chordKeys,
  chordText,
  isSubmitChord,
  matchesChord,
  submitChord,
} from './keys';
export type { KeyLike } from './keys';
export {
  LIST_KEYS,
  nearestFocusable,
  nearestSurvivor,
  tabStopKey,
  treeKey,
  TYPE_AHEAD_KEYS,
  typeAhead,
} from './treeNav';
export type { TreeKeyAction, TreeNode } from './treeNav';
export { matchRange } from './textRange';
export type { TextRange } from './textRange';
export { hslChannelsToHex } from './color';
export { heldAcrossRail } from './railCrossing';
export type { Held, PanelExtent } from './railCrossing';
