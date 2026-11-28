export { buildTree, commentBadge, flattenTree, subtreeChanges } from './model';
export type {
  FileBadges,
  FolderTally,
  ItemRow,
  TreeFolder,
  TreeSection,
  TreeSelection,
} from './model';
export { treeOrder } from './treeOrder';
export { filesModule, useTreeVersion } from './store';
export { absolutePath, fileRef, isOutsideWorktree } from './fileRef';
export type { LineRange } from './fileRef';
export type { OpenOptions } from './openOptions';
