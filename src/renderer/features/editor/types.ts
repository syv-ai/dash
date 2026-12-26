import type { PrProvider } from '@shared/pr';

/** Which slice of history the user is reviewing. */
export type EditorView =
  | { kind: 'working'; ref: 'HEAD' | 'index' }
  | { kind: 'commit'; hash: string }
  /** A PR's diff: its merge-base against its head, with its review threads.
   *  `live`: the right side is the working-tree file (the checkout is at the
   *  head, clean), editable; otherwise the head, read-only. */
  | {
      kind: 'pr';
      provider: PrProvider;
      number: number;
      base: string;
      head: string;
      live?: boolean;
    };

/** The working tree against HEAD: the view a task's editor opens on. */
export const WORKING_VIEW: EditorView = { kind: 'working', ref: 'HEAD' };

/** The commit a view's right side is of: a commit's, or a PR's head; null for
 *  the working file, which a PR view that is `live` shows too. */
export function shownRevision(view: EditorView): string | null {
  if (view.kind === 'commit') return view.hash;
  return view.kind === 'pr' && !view.live ? view.head : null;
}

/** The view's right side is read-only: a commit, or a PR's head that isn't
 *  the live working file. */
export const readOnlyView = (view: EditorView): boolean => shownRevision(view) !== null;

/** The commit a view's files are listed at, and what it diffs against
 *  (undefined: its parent): a commit's, or a PR's head (a live PR view's
 *  working tree is that head); null for the working views. */
export function frozenCommit(view: EditorView): { hash: string; base?: string } | null {
  if (view.kind === 'commit') return { hash: view.hash };
  if (view.kind === 'pr') return { hash: view.head, base: view.base };
  return null;
}

export interface CommitSummary {
  hash: string;
  shortHash: string;
  subject: string;
  /** Full commit body (without subject); '' when the commit has no body. */
  body: string;
  authorName: string;
  authorDate: number;
  /** Lines added/removed by this commit (0 for merges). */
  additions: number;
  deletions: number;
}
