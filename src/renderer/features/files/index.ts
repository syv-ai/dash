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
export { nextStop, placeOrder, treeOrder, type NavStop } from './treeOrder';
export { filesModule, onTreeChanged, useTreeVersion, useTreeWatch } from './store';
export { repoListing, type RepoListingKey } from './repoListing';
export { absolutePath, fileRef, isOutsideWorktree } from './fileRef';
export type { OpenOptions } from './openOptions';
export { describeSearchCount } from './searchRows';
export {
  contentSearchFailure,
  folderContentChanged,
  useFileContentSearch,
  useTypedContent,
} from './contentSearch';
/** @internal Test seam: git's module test checks a status change searches again. */
export { fileContentSearch } from './contentSearch';
export type { SearchEntry } from './searchRows';
/** @internal Test seam: git's stage act is checked through the tree's answer to ⌘↵. */
export { rowActHandlers } from './rowAct';
export type { ViewedColumn } from './rowAct';
