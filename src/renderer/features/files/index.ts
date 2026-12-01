export { buildTree, commentBadge, subtreeChanges } from './model';
/** @internal Test seam: git's change-sections test flattens the tree it builds. */
export { flattenTree } from './model';
export type {
  FileBadges,
  FolderTally,
  ItemRow,
  TreeFolder,
  TreeSection,
  TreeSelection,
} from './model';
export { treeOrder } from './treeOrder';
export { filesModule, onTreeChanged, useTreeVersion, useTreeWatch } from './store';
export { absolutePath, fileRef, isOutsideWorktree } from './fileRef';
export type { LineRange } from './fileRef';
export type { OpenOptions } from './openOptions';
